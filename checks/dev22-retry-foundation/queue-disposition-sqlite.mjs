// DEV-22 · explicit blocked disposition in one owned SQLite fixture.
// Disconnected opt-in calibration. Never use as an application migration.
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {summarizeQueueDisposition} from './queue-disposition.mjs';

const OPT_IN = '--owned-local-queue-disposition';
const AS_OF = 1_800_000_000_000;
const LIMIT = 64;
const LONG_AGO = AS_OF - 600_000;
const SHORT_AGO = AS_OF - 20_000;
const FUTURE_RETRY = AS_OF + 30_000;
const PAST_RETRY = AS_OF - 3_000;
const COMPLETE_SCOPE = 1;
const OVERFLOW_SCOPE = 2;
const REASONS = new Set([
  'final_integrity_conflict',
  'unsupported_reward_policy',
  'invalid_award_contract',
]);

let phase = 'owned_temp';
function require(ok){
  if (!ok) throw new Error('queue_disposition_fixture_unverified');
}

function transaction(db, start, body){
  db.exec(start);
  try{
    const out = body();
    db.exec('COMMIT');
    return out;
  }catch(error){
    // Report one generic failure, never SQLite values or paths.
    try{ db.exec('ROLLBACK'); }catch{}
    throw error;
  }
}

function createBaseline(db){
  db.exec(`
    CREATE TABLE fixture_unresolved_queue (
      local_row INTEGER PRIMARY KEY,
      scope INTEGER NOT NULL,
      queued_at INTEGER NOT NULL CHECK(queued_at >= 0),
      retry_at INTEGER NOT NULL CHECK(retry_at >= queued_at),
      attempts INTEGER NOT NULL CHECK(attempts >= 0)
    ) STRICT
  `);
  const insert = db.prepare(`
    INSERT INTO fixture_unresolved_queue(local_row,scope,queued_at,retry_at,attempts)
    VALUES (?,?,?,?,?)
  `);
  // Deliberately write legacy-shaped rows before adding the optional pair.
  insert.run(1,COMPLETE_SCOPE,LONG_AGO,PAST_RETRY,800);
  insert.run(2,COMPLETE_SCOPE,SHORT_AGO,FUTURE_RETRY,0);
  insert.run(3,COMPLETE_SCOPE,SHORT_AGO,PAST_RETRY,2);
  insert.run(4,COMPLETE_SCOPE,SHORT_AGO,FUTURE_RETRY,1);
  for(let i=1;i<=LIMIT+1;i++){
    insert.run(1_000+i,OVERFLOW_SCOPE,LONG_AGO,i%2 ? PAST_RETRY : FUTURE_RETRY,i);
  }
  // An unrelated synthetic scope must never appear in either own selection.
  insert.run(2_000,3,LONG_AGO,PAST_RETRY,9);
}

function commitExplicitDispositions(db){
  db.exec(`
    ALTER TABLE fixture_unresolved_queue ADD COLUMN blocked_reason TEXT
      CHECK(blocked_reason IS NULL OR blocked_reason IN (
        'final_integrity_conflict','unsupported_reward_policy','invalid_award_contract'
      ));
    ALTER TABLE fixture_unresolved_queue ADD COLUMN blocked_at INTEGER
      CHECK((blocked_reason IS NULL) = (blocked_at IS NULL))
      CHECK(blocked_at IS NULL OR blocked_at >= queued_at);
  `);
  const setBlock = db.prepare(`
    UPDATE fixture_unresolved_queue SET blocked_reason=?,blocked_at=?
    WHERE scope=? AND local_row=? AND blocked_reason IS NULL AND blocked_at IS NULL
  `);
  // These are predeclared fixture decisions; note no association with retry
  // count, error text, age, or whether the old retry time was due.
  require(setBlock.run('final_integrity_conflict',AS_OF-1_000,COMPLETE_SCOPE,3).changes === 1);
  require(setBlock.run('unsupported_reward_policy',AS_OF-1_000,COMPLETE_SCOPE,4).changes === 1);
  // Only as a real 65th-row overflow witness; this row is never summarized.
  require(setBlock.run('invalid_award_contract',AS_OF-1_000,OVERFLOW_SCOPE,1_065).changes === 1);
}

function adapterReadOwnedScope(db, scope){
  require(scope === COMPLETE_SCOPE || scope === OVERFLOW_SCOPE);
  // One stable order, a fixed literal upper bound, and an exact scope bind.
  // The key/owner do not enter the pure projection or the output.
  const entries = db.prepare(`
    SELECT queued_at,retry_at,attempts,blocked_reason,blocked_at
    FROM fixture_unresolved_queue WHERE scope=?
    ORDER BY local_row ASC LIMIT 65
  `).all(scope);
  require(entries.length <= LIMIT+1);
  const overflow = entries.length === LIMIT+1;
  const rows = entries.slice(0,LIMIT).map(e=>{
    const {queued_at,retry_at,attempts,blocked_reason,blocked_at} = e;
    require([queued_at,retry_at,attempts].every(Number.isSafeInteger) &&
      queued_at >= 0 && queued_at <= AS_OF && retry_at >= queued_at && attempts >= 0);
    if(blocked_reason !== null || blocked_at !== null){
      require(REASONS.has(blocked_reason) && Number.isSafeInteger(blocked_at) &&
        blocked_at >= queued_at && blocked_at <= AS_OF);
      return {state:'blocked',reason:blocked_reason};
    }
    const age = AS_OF-queued_at;
    return {
      state:'pending',retryDue:retry_at <= AS_OF,
      ageBucket:age<60_000?'lt_60s':age<300_000?'60s_to_lt_5m':'gte_5m',
      attempts:Math.min(255,attempts),attemptsClipped:attempts>255,
    };
  });
  return {coverage:overflow?'bounded_prefix':'complete',rows};
}

async function run(){
  const root = await mkdtemp(join(tmpdir(),'snake-queue-disposition-owned-'));
  const path = join(root,'fixture.sqlite');
  let writable, readable, wroteClosed = true, readClosed = true;
  try{
    phase = 'fixture_writer';
    wroteClosed = false;
    writable = new DatabaseSync(path);
    transaction(writable,'BEGIN IMMEDIATE',()=>createBaseline(writable));
    transaction(writable,'BEGIN IMMEDIATE',()=>commitExplicitDispositions(writable));
    writable.close();
    writable = undefined;
    wroteClosed = true;

    phase = 'owned_readonly_reopen';
    readClosed = false;
    readable = new DatabaseSync(path,{readOnly:true});
    readable.exec('PRAGMA query_only=ON');
    const materialized = transaction(readable,'BEGIN',()=>{
      const complete = adapterReadOwnedScope(readable, COMPLETE_SCOPE);
      const prefix = adapterReadOwnedScope(readable, OVERFLOW_SCOPE);
      // The old highly retried row must still be due pending after a real
      // restart. Compare privately; report no retry count/timestamp.
      const legacyDue = complete.rows[0];
      require(isDeepStrictEqual(legacyDue,{
        state:'pending',retryDue:true,ageBucket:'gte_5m',attempts:255,attemptsClipped:true,
      }));
      return {
        complete:summarizeQueueDisposition(complete),
        prefix:summarizeQueueDisposition(prefix),
      };
    });
    require(isDeepStrictEqual(materialized.complete,{
      schema:'own-reward-queue-disposition-v1',coverage:'complete',sampledRows:4,
      pending:{sampledTotal:2,sampledDue:1,sampledWaiting:1},
      blocked:{sampledTotal:2,sampledByReason:{
        final_integrity_conflict:1,unsupported_reward_policy:1,invalid_award_contract:0,
      }},
    }));
    require(isDeepStrictEqual(materialized.prefix,{
      schema:'own-reward-queue-disposition-v1',coverage:'bounded_prefix',sampledRows:64,
      pending:{sampledTotal:64,sampledDue:32,sampledWaiting:32},
      blocked:{sampledTotal:0,sampledByReason:{
        final_integrity_conflict:0,unsupported_reward_policy:0,invalid_award_contract:0,
      }},
    }));
    readable.close();
    readable = undefined;
    readClosed = true;
    return {
      scope:'owned disposable SQLite fixture; explicit test decisions only; no app queue',
      reopenedReadOnly:true, legacyRowStillDuePending:true, actualOverflowWitness:true,
      complete:materialized.complete, bounded:materialized.prefix,
    };
  }finally{
    try{
      if(readable){ readable.close(); readClosed = true; }
    }finally{
      if(writable){ writable.close(); wroteClosed = true; }
      // Never discard an uncertain constructor/connection. This can only
      // retain the directory this invocation made, not access any other DB.
      if(wroteClosed && readClosed){
        try{ await rm(root,{recursive:true}); }
        catch{ phase = 'owned_temp_cleanup'; throw new Error('owned_temp_cleanup'); }
      }
    }
  }
}

if(process.argv.length !== 3 || process.argv[2] !== OPT_IN){
  console.log(JSON.stringify({status:'skipped',scope:'explicit owned-local-queue-disposition opt-in required'}));
}else{
  try{
    console.log(JSON.stringify({...await run(),ownedFixtureRemoved:true}));
  }catch{
    console.log(JSON.stringify({status:'unverified',phase}));
    process.exitCode = 1;
  }
}
