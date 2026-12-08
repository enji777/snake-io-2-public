import {DatabaseSync} from 'node:sqlite';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {createHash} from 'node:crypto';
import {summarizeQueueDisposition} from './queue-disposition.mjs';

const OPT_IN='--owned-local-queue-manual-retry';
const SCOPE='fixture-only';
const BLOCKED='fixture-event-a';
const SETTLED='fixture-event-b';
const APPROVED='fixture-command-a';
const REJECTED='fixture-command-b';
const BASE=1_000_000;
const APPLIED_AT=BASE+900_000;
const REPLAY_AT=APPLIED_AT+25_000;
const REJECTED_AT=REPLAY_AT+40_000;

let phase='setup';
const need=(value)=>{if(!value)throw new Error('invariant');};
const same=(a,b)=>need(isDeepStrictEqual(a,b));
const digest=(bytes)=>createHash('sha256').update(bytes).digest('hex');
function transaction(db,begin,work){
  db.exec(begin);
  try{
    const out=work();
    db.exec('COMMIT');
    return out;
  }catch(error){
    try{ db.exec('ROLLBACK'); }catch{}
    throw error;
  }
}
function createFixture(db){
  db.exec(`
    CREATE TABLE fixture_events(
      scope TEXT NOT NULL, event_id TEXT NOT NULL,
      payload BLOB NOT NULL, payload_digest TEXT NOT NULL,
      attempts INTEGER NOT NULL CHECK(attempts>=0),
      kind TEXT NOT NULL, reward_rule TEXT NOT NULL,
      queued_at INTEGER NOT NULL, retry_at INTEGER NOT NULL CHECK(retry_at>=queued_at),
      updated_at INTEGER NOT NULL CHECK(updated_at>=queued_at),
      blocked_reason TEXT, blocked_at INTEGER, settled_at INTEGER,
      CHECK((blocked_reason IS NULL)=(blocked_at IS NULL)),
      CHECK(blocked_reason IS NULL OR blocked_reason='final_integrity_conflict'),
      CHECK(blocked_at IS NULL OR blocked_at>=queued_at),
      CHECK(settled_at IS NULL OR (blocked_reason IS NULL AND settled_at>=queued_at)),
      PRIMARY KEY(scope,event_id)
    ) STRICT;
    CREATE TABLE fixture_operator_commands(
      scope TEXT NOT NULL, command_id TEXT NOT NULL, event_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind='retry_same_event'),
      decision TEXT NOT NULL CHECK(decision='accepted'),
      acted_at INTEGER NOT NULL,
      PRIMARY KEY(scope,command_id),
      FOREIGN KEY(scope,event_id) REFERENCES fixture_events(scope,event_id)
    ) STRICT;
    CREATE TABLE fixture_result_receipts(
      scope TEXT NOT NULL, event_id TEXT NOT NULL, award INTEGER NOT NULL,
      receipt_blob BLOB NOT NULL, PRIMARY KEY(scope,event_id),
      FOREIGN KEY(scope,event_id) REFERENCES fixture_events(scope,event_id)
    ) STRICT;
    CREATE TABLE fixture_wallets(
      scope TEXT NOT NULL, wallet_id TEXT NOT NULL, balance INTEGER NOT NULL,
      PRIMARY KEY(scope,wallet_id)
    ) STRICT;
    CREATE TABLE fixture_ledger(
      scope TEXT NOT NULL, event_id TEXT NOT NULL, wallet_id TEXT NOT NULL, delta INTEGER NOT NULL,
      PRIMARY KEY(scope,event_id),
      FOREIGN KEY(scope,event_id) REFERENCES fixture_result_receipts(scope,event_id),
      FOREIGN KEY(scope,wallet_id) REFERENCES fixture_wallets(scope,wallet_id)
    ) STRICT;
  `);
  const addEvent=db.prepare(`INSERT INTO fixture_events VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const a=Buffer.from([0,31,255,1,7]);
  const b=Buffer.from([4,8,0,254,1]);
  // Buffer bytes are deliberately non-text to distinguish bytewise preservation.
  addEvent.run(SCOPE,BLOCKED,a,digest(a),17,'fixture-award','fixture-rule',BASE,
    BASE+60_000,BASE+70_000,'final_integrity_conflict',BASE+70_000,null);
  addEvent.run(SCOPE,SETTLED,b,digest(b),2,'fixture-award','fixture-rule',BASE,
    BASE+100_000,BASE+100_000,null,null,BASE+100_000);
  db.prepare('INSERT INTO fixture_result_receipts VALUES (?,?,?,?)').run(
    SCOPE,SETTLED,9,Buffer.from([0,63,255]));
  db.prepare('INSERT INTO fixture_wallets VALUES (?,?,?)').run(SCOPE,'fixture-wallet',44);
  db.prepare('INSERT INTO fixture_ledger VALUES (?,?,?,?)').run(SCOPE,SETTLED,'fixture-wallet',9);
}

function fixtureCommand(db,commandId,eventId,now){
  // The caller here is the test fixture driver, not a production authority.
  // No CLI/request text feeds these statements. This operation never settles.
  return transaction(db,'BEGIN IMMEDIATE',()=>{
    const seen=db.prepare(`SELECT event_id, decision, acted_at FROM fixture_operator_commands
      WHERE scope=? AND command_id=?`).get(SCOPE,commandId);
    if(seen){
      need(seen.event_id===eventId);
      return seen;
    }
    const result=db.prepare(`UPDATE fixture_events
        SET blocked_reason=NULL, blocked_at=NULL, retry_at=?, updated_at=?
        WHERE scope=? AND event_id=? AND settled_at IS NULL
          AND blocked_reason IS NOT NULL AND blocked_at IS NOT NULL
          AND updated_at<=?`).run(now,now,SCOPE,eventId,now);
    if(result.changes===0)return null;
    need(result.changes===1);
    const audit=db.prepare(`INSERT INTO fixture_operator_commands
        (scope,command_id,event_id,kind,decision,acted_at)
        VALUES (?,?,?,'retry_same_event','accepted',?)`).run(SCOPE,commandId,eventId,now);
    need(audit.changes===1);
    return db.prepare(`SELECT event_id,decision,acted_at FROM fixture_operator_commands
      WHERE scope=? AND command_id=?`).get(SCOPE,commandId);
  });
}

function readBack(db){
  return {
    events:db.prepare(`SELECT scope,event_id,hex(payload) AS payload_bytes,payload_digest,attempts,kind,
      reward_rule,queued_at,retry_at,updated_at,blocked_reason,blocked_at,settled_at
      FROM fixture_events WHERE scope=? ORDER BY event_id LIMIT 3`).all(SCOPE),
    commands:db.prepare(`SELECT scope,command_id,event_id,kind,decision,acted_at
      FROM fixture_operator_commands WHERE scope=? ORDER BY command_id LIMIT 3`).all(SCOPE),
    receipt:db.prepare(`SELECT scope,event_id,award,hex(receipt_blob) AS receipt_bytes
      FROM fixture_result_receipts WHERE scope=? ORDER BY event_id LIMIT 2`).all(SCOPE),
    ledger:db.prepare(`SELECT scope,event_id,wallet_id,delta FROM fixture_ledger
      WHERE scope=? ORDER BY event_id LIMIT 2`).all(SCOPE),
    wallet:db.prepare(`SELECT scope,wallet_id,balance FROM fixture_wallets
      WHERE scope=? ORDER BY wallet_id LIMIT 2`).all(SCOPE),
  };
}
function equalAwardState(a,b){
  for(const field of ['receipt','ledger','wallet'])same(a[field],b[field]);
}

async function run(){
  const root=await mkdtemp(join(tmpdir(),'snake-queue-manual-retry-owned-'));
  const filename=join(root,'fixture.sqlite');
  let writable,readable,wroteClosed=true,readClosed=true;
  try{
    phase='owned_writer';
    wroteClosed=false;
    writable=new DatabaseSync(filename);
    writable.exec('PRAGMA foreign_keys=ON');
    transaction(writable,'BEGIN IMMEDIATE',()=>createFixture(writable));
    const initial=transaction(writable,'BEGIN',()=>readBack(writable));
    need(initial.events.length===2&&initial.commands.length===0&&initial.receipt.length===1&&
      initial.ledger.length===1&&initial.wallet.length===1);
    const [blockedBefore,settledBefore]=initial.events;
    need(blockedBefore.event_id===BLOCKED&&blockedBefore.blocked_reason==='final_integrity_conflict'&&
      blockedBefore.settled_at===null&&settledBefore.event_id===SETTLED&&settledBefore.settled_at!==null);

    phase='audit_failure_rolls_back_retry';
    // Witness the event update inside the transaction, then fail its audit
    // insert. A failure before that update must not satisfy this checkpoint.
    writable.exec(`
      CREATE TEMP TRIGGER fixture_abort_after_retry_update
      BEFORE INSERT ON fixture_operator_commands
      WHEN EXISTS (
        SELECT 1 FROM fixture_events e
        WHERE e.scope=NEW.scope AND e.event_id=NEW.event_id
          AND e.blocked_reason IS NULL AND e.blocked_at IS NULL
          AND e.retry_at=NEW.acted_at AND e.updated_at=NEW.acted_at
      )
      BEGIN SELECT RAISE(ABORT,'fixture_after_retry_update'); END;
    `);
    let stagedAndRejected=false;
    try{fixtureCommand(writable,APPROVED,BLOCKED,APPLIED_AT);}
    catch(error){stagedAndRejected=error?.message==='fixture_after_retry_update';}
    need(stagedAndRejected);
    same(transaction(writable,'BEGIN',()=>readBack(writable)),initial);
    writable.exec('DROP TRIGGER fixture_abort_after_retry_update');

    phase='committed_retry_reply_lost';
    const lostReply=Symbol('fixture_committed_reply_lost');
    let callerSawLoss=false;
    try{
      // The command returns only after COMMIT; drop that return before
      // the simulated caller can observe it. No listener or response is sent.
      need(fixtureCommand(writable,APPROVED,BLOCKED,APPLIED_AT)?.decision==='accepted');
      throw lostReply;
    }catch(error){callerSawLoss=error===lostReply;}
    need(callerSawLoss);
    writable.close();
    writable=undefined;
    wroteClosed=true;

    phase='fresh_connection_replay_after_lost_reply';
    wroteClosed=false;
    writable=new DatabaseSync(filename);
    writable.exec('PRAGMA foreign_keys=ON');
    // Read the committed state from a different connection, not a received
    // response or cached JS object from the original command call.
    const committed=transaction(writable,'BEGIN',()=>readBack(writable));
    const accepted=fixtureCommand(writable,APPROVED,BLOCKED,REPLAY_AT);
    need(accepted?.decision==='accepted'&&accepted.event_id===BLOCKED&&accepted.acted_at===APPLIED_AT);
    const applied=transaction(writable,'BEGIN',()=>readBack(writable));
    same(applied,committed);
    need(applied.events.length===2&&applied.commands.length===1);
    same({...applied.events[0]},{
      ...blockedBefore,blocked_reason:null,blocked_at:null,retry_at:APPLIED_AT,updated_at:APPLIED_AT,
    });
    same(applied.events[1],settledBefore);
    equalAwardState(applied,initial);

    phase='replay_and_settled';
    const replay=fixtureCommand(writable,APPROVED,BLOCKED,REPLAY_AT);
    same(replay,accepted);
    same(transaction(writable,'BEGIN',()=>readBack(writable)),applied);
    need(fixtureCommand(writable,REJECTED,BLOCKED,REJECTED_AT)===null);
    same(transaction(writable,'BEGIN',()=>readBack(writable)),applied);
    need(fixtureCommand(writable,REJECTED,SETTLED,REJECTED_AT)===null);
    same(transaction(writable,'BEGIN',()=>readBack(writable)),applied);
    let rejectedMismatchedBinding=false;
    try{fixtureCommand(writable,APPROVED,SETTLED,REJECTED_AT);}
    catch(error){rejectedMismatchedBinding=error?.message==='invariant';}
    need(rejectedMismatchedBinding);
    same(transaction(writable,'BEGIN',()=>readBack(writable)),applied);
    writable.close();
    writable=undefined;
    wroteClosed=true;

    phase='closed_readonly_reopen';
    readClosed=false;
    readable=new DatabaseSync(filename,{readOnly:true});
    readable.exec('PRAGMA query_only=ON');
    const persisted=transaction(readable,'BEGIN',()=>{
      const state=readBack(readable);
      const rows=readable.prepare(`SELECT queued_at,retry_at,attempts,blocked_reason,blocked_at
        FROM fixture_events WHERE scope=? AND settled_at IS NULL ORDER BY event_id LIMIT 2`).all(SCOPE);
      need(rows.length===1);
      const converted=rows.map(({queued_at,retry_at,attempts,blocked_reason,blocked_at})=>{
        need(blocked_reason===null&&blocked_at===null);
        const age=REJECTED_AT-queued_at;
        return {state:'pending',retryDue:retry_at<=REJECTED_AT,
          ageBucket:age<60_000?'lt_60s':age<300_000?'60s_to_lt_5m':'gte_5m',
          attempts:Math.min(attempts,255),attemptsClipped:attempts>255};
      });
      return {state,summary:summarizeQueueDisposition({coverage:'complete',rows:converted})};
    });
    same(persisted.state,applied);
    need(persisted.summary.sampledRows===1&&persisted.summary.pending.sampledTotal===1&&
      persisted.summary.pending.sampledDue===1&&persisted.summary.blocked.sampledTotal===0);
    readable.close();
    readable=undefined;
    readClosed=true;
    return {
      scope:'owned disposable SQLite; fixture authorization only; no app queue',
      syntheticEventRows:2,transitions:1,sameOriginalEvent:true,preservedEventPayloadAndPolicy:true,
      acceptedCommandAudits:1,committedReplyLossSimulated:true,
      replayFromFreshConnectionReturnedOriginalDecision:true,replayRecordedDecisionWithoutMutation:true,
      auditFailureAfterStagingRolledBackEvent:true,conflictingEventBindingRejectedWithoutMutation:true,
      alreadyPendingFreshCommandRejectedWithoutMutation:true,
      settledCommandRejectedWithoutMutation:true,preexistingAwardStateUnchanged:true,
      reopenedReadOnly:true,unresolved:persisted.summary,
    };
  }finally{
    try{if(readable){readable.close();readClosed=true;}}
    finally{
      if(writable){writable.close();wroteClosed=true;}
      if(wroteClosed&&readClosed){
        try{await rm(root,{recursive:true});}
        catch{phase='owned_temp_cleanup';throw new Error('owned_temp_cleanup');}
      }
    }
  }
}

if(process.argv.length!==3||process.argv[2]!==OPT_IN){
  console.log(JSON.stringify({status:'skipped',scope:'explicit owned-local-queue-manual-retry opt-in required'}));
}else{
  try{console.log(JSON.stringify({...await run(),ownedFixtureRemoved:true}));}
  catch{console.log(JSON.stringify({status:'unverified',phase}));process.exitCode=1;}
}
