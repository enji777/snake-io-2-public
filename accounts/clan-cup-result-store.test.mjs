import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {makeSqliteClans} from './clans-sqlite.mjs';
import {makeSqliteClanScrimmage} from './clan-scrimmage-sqlite.mjs';
import {makeSqliteClanTeamRoster} from './clan-team-authority-sqlite.mjs';
import {makeSqliteClanTeamMatchStore} from './clan-team-match-store.mjs';
import {makeSqliteClanCupStore} from './clan-cup-store.mjs';
import {makeSqliteClanCupResultStore} from './clan-cup-result-store.mjs';
import {makeSqliteClanCupProgressStore} from './clan-cup-progress-store.mjs';
import {migrateSqliteClanCupAttemptSchema} from './clan-cup-attempt-schema.mjs';
import {makeSqliteClanCupReplayGate} from './clan-cup-replay-gate.mjs';

const names=['AlphaBossLongNickname','AlphaMateLongNickname','BravoBoss','BravoMate','CharlieBoss','CharlieMate','DeltaBoss','DeltaMate','OutsideOne'];
const tags=['AA','BB','CC','DD'];
const actor=id=>()=>id;
const randomMatch=()=>`clan_${randomBytes(32).toString('hex')}`;
const result=(left,right)=>({
 cause:'time',winner:left===right?null:left>right?'amber':'mint',
 teams:[{team:'amber',color:'#f6ac63',score:left},{team:'mint',color:'#7df0b6',score:right}],
});
function fixture(t,{auto=false}={}){
 const dir=mkdtempSync(join(tmpdir(),'snake-cup-result-')),file=join(dir,'private.sqlite');
 let db,clans,scrimmage,roster,matches,cup,receipts,tx,versionedAttempts=false;
 let at=50_000;
 const clock=()=>at;
 const fail=(status,code)=>{const e=Error(code);e.status=status;throw e;};
 function open(){
  db=new DatabaseSync(file);
  db.exec(`PRAGMA foreign_keys=ON;PRAGMA journal_mode=WAL;PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS accounts(id INTEGER PRIMARY KEY,name TEXT NOT NULL,name_key TEXT NOT NULL UNIQUE,
       balance INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS ledger(action_key TEXT PRIMARY KEY,delta INTEGER NOT NULL) STRICT;
    INSERT OR IGNORE INTO ledger VALUES('ordinary:sentinel',29)`);
  const add=db.prepare('INSERT OR IGNORE INTO accounts VALUES(?,?,?,?)');
  names.forEach((name,index)=>add.run(index+1,name,name.toLowerCase(),100+index));
  tx=fn=>{
    db.exec('BEGIN IMMEDIATE');
    try{const value=fn();db.exec('COMMIT');return value;}
    catch(error){db.exec('ROLLBACK');throw error;}
  };
  clans=makeSqliteClans(db,{now:clock,fail,writeTransaction:tx});
  scrimmage=makeSqliteClanScrimmage(db,{now:clock,fail,writeTransaction:tx});
  cup=makeSqliteClanCupStore(db,{now:clock,fail,writeTransaction:tx});
  roster=makeSqliteClanTeamRoster(db,{now:clock});
  const cupReceipts=auto?{
    attachMatchTx:data=>receipts.attachMatchTx(data),
    settleMatchTx:data=>receipts.settleMatchTx(data),
  }:null;
  matches=makeSqliteClanTeamMatchStore(db,{clock,writeTransaction:tx,readRoster:roster,cupReceipts});
  receipts=makeSqliteClanCupResultStore(db,{clock,writeTransaction:tx,versionedAttempts});
 }
 open();
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
 function add(leader,member){
  clans.mutate('invite',actor(leader),{username:names[member-1]});
  const {id}=clans.read(actor(member)).invites[0];
  clans.mutate('accept',actor(member),{id});
 }
 tags.forEach((tag,index)=>{
  const leader=index*2+1;
  clans.mutate('create',actor(leader),{name:tag+' clan',tag});add(leader,leader+1);
  cup.register(actor(leader),{teammate:names[leader]});
 });
 return {
   add,move:ms=>{at+=ms;},db:()=>db,store:()=>receipts,tx:fn=>tx(fn),
   bind(game,{challengeId,teams}){return tx(()=>receipts.bindChallengeTx({game,challengeId,teams}));},
   attach({challengeId,matchId}){return tx(()=>receipts.attachMatchTx({challengeId,matchId}));},
   settle({challengeId,matchId}){return tx(()=>receipts.settleMatchTx({challengeId,matchId}));},
   remove(id){clans.mutate('remove',actor(id),{tag:tags[(id-1)/2],username:names[id]});},
   ready(left,right){
    const first=id=>names[id-1],second=id=>names[id];
    const {id:challengeId}=scrimmage.mutate('create',actor(left),{
      opponentTag:tags[(right-1)/2],first:first(left),second:second(left),
    }).challenge;
    scrimmage.mutate('accept',actor(right),{id:challengeId,first:second(right),second:first(right)});
    const {teams}=roster(left);
    return {challengeId,matchId:randomMatch(),teams};
   },
   cancel(leader,id){scrimmage.mutate('cancel',actor(leader),{id});},
   start:data=>matches.start(data),
   finish:({matchId},res)=>matches.finish({matchId,result:res}),
   recover:()=>matches.recoverAbandoned(),
   abort:({matchId})=>matches.abort({matchId}),
   reopen(versioned=versionedAttempts){versionedAttempts=versioned;db.close();open();},
   economy:()=>({
    accounts:db.prepare('SELECT id,balance FROM accounts ORDER BY id').all(),
    ordinary:db.prepare('SELECT action_key,delta FROM ledger ORDER BY action_key').all(),
   }),
 };
}
function complete(f,p,r){assert.ok(f.start(p));assert.ok(f.attach(p));assert.ok(f.finish(p,r));return f.settle(p);}
const receipt=({challengeId,matchId},game,winnerTag,state='advanced',cause='time')=>
 ({game,challengeId,matchId,state,cause,winnerTag});

test('both semis and final advance only from attached authoritative exact seats; actual side can reverse seed',t=>{
 const f=fixture(t),before=f.economy();
 const wrong=f.ready(1,3);
 assert.equal(f.bind(1,wrong),null);
 assert.equal(f.bind(3,wrong),null); // No two semifinal wins yet.
 assert.ok(f.start(wrong));assert.equal(f.attach(wrong),null);
 assert.ok(f.finish(wrong,result(2,1)));assert.equal(f.settle(wrong),null);
 f.cancel(1,wrong.challengeId);
 const a=f.ready(7,1),b=f.ready(3,5);
 assert.equal(a.teams[1].players[0].nick.length,18);
 assert.throws(()=>f.store().bindChallengeTx({game:1,challengeId:a.challengeId,teams:a.teams}),/transaction_required/);
 assert.equal(f.bind(2,a),null);
 assert.ok(f.bind(1,a));
 assert.deepEqual(f.bind(1,a),{game:1,challengeId:a.challengeId});
 assert.ok(f.bind(2,b));
 assert.throws(()=>f.attach(a),/receipt_conflict/);
 assert.ok(f.start(a));
 assert.throws(()=>f.settle(a),/receipt_conflict/);
 assert.ok(f.attach(a)); // Seed AA-DD but actual amber side DD.
 assert.ok(f.finish(a,result(9,1)));
 assert.deepEqual(f.settle(a),receipt(a,1,'DD'));
 assert.deepEqual(f.settle(a),receipt(a,1,'DD'));
 const finishB=complete(f,b,result(2,4));
 assert.deepEqual(finishB,receipt(b,2,'CC'));
 f.cancel(7,a.challengeId);f.cancel(3,b.challengeId);
 f.reopen();
 assert.deepEqual(f.settle(b),finishB); // Reopen without active challenge holds.
 const badFinal=f.ready(7,3); // Loser BB is not a finalist.
 assert.equal(f.bind(3,badFinal),null);
 f.cancel(7,badFinal.challengeId);
 const final=f.ready(5,7);
 assert.deepEqual(f.bind(3,final),{game:3,challengeId:final.challengeId});
 assert.deepEqual(complete(f,final,result(3,8)),receipt(final,3,'DD'));
 assert.equal(f.db().prepare('SELECT count(*) n FROM clan_cup_advancement_v1').get().n,3);
 assert.deepEqual(f.economy(),before);
});

test('draws and prior-owner aborts are unresolved with no winner or slot reuse',t=>{
 const f=fixture(t);
 const a=f.ready(1,7),b=f.ready(3,5);
 assert.ok(f.bind(1,a));assert.ok(f.bind(2,b));
 assert.deepEqual(complete(f,a,result(4,4)),receipt(a,1,null,'unresolved','draw'));
 assert.ok(f.start(b));assert.ok(f.attach(b));
 f.remove(3); // Mid-match roster changes must not block trusted recovery.
 f.cancel(3,b.challengeId);
 f.reopen();
 assert.equal(f.recover(),1);
 assert.deepEqual(f.settle(b),receipt(b,2,null,'unresolved','aborted'));
 assert.deepEqual(f.settle(b),receipt(b,2,null,'unresolved','aborted'));
 f.cancel(1,a.challengeId);
 const again=f.ready(1,7);
 assert.equal(f.bind(1,again),null);
 assert.equal(f.bind(3,again),null);
 assert.equal(f.db().prepare('SELECT count(*) n FROM clan_cup_advancement_v1 WHERE winner_entry IS NOT NULL').get().n,0);
});

test('same-ms rejoin and a durable match that predates binding cannot unlock a seeded cup slot',t=>{
 const f=fixture(t);
 const a=f.ready(1,7);
 assert.ok(f.start(a));
 assert.equal(f.bind(1,a),null);
 assert.ok(f.finish(a,result(1,4)));
 assert.equal(f.settle(a),null);
 f.cancel(1,a.challengeId);
 f.remove(1);f.add(1,2);
 const b=f.ready(1,7);
 assert.equal(f.bind(1,b),null); // Same names and identical clock, but no longer the frozen incarnation.
 assert.equal(f.db().prepare('SELECT count(*) n FROM clan_cup_binding_v1').get().n,0);
});

test('bound receipt mismatch fails closed; encompassing rollback revokes staged attachment',t=>{
 const f=fixture(t);
 const a=f.ready(1,7),b=f.ready(3,5);
 assert.ok(f.bind(1,a));assert.ok(f.bind(2,b));assert.ok(f.start(a));
 assert.throws(()=>f.attach({...a,challengeId:b.challengeId}),/receipt_conflict/);
 const matchAt=()=>f.db().prepare('SELECT match_serial FROM clan_cup_binding_v1 WHERE game=1').get().match_serial;
 assert.throws(()=>f.tx(()=>{
   assert.ok(f.store().attachMatchTx({matchId:a.matchId,challengeId:a.challengeId}));
   throw Error('fixture rollback after receipt');
 }),/fixture rollback/);
 assert.equal(matchAt(),null);
 assert.ok(f.attach(a));assert.ok(matchAt());
 assert.throws(()=>f.tx(()=>f.store().settleMatchTx({
   matchId:a.matchId,challengeId:a.challengeId,result:result(99,0),
 })),/invalid_clan_cup_receipt/);
 assert.ok(f.finish(a,result(3,2)));
 assert.deepEqual(f.settle(a),receipt(a,1,'AA'));
});

test('opt-back-in startup reconciles only already attached terminal matches once',t=>{
 const f=fixture(t);
 const a=f.ready(1,7),b=f.ready(3,5);
 assert.ok(f.bind(1,a));assert.ok(f.bind(2,b));
 assert.ok(f.start(a));assert.ok(f.attach(a));assert.ok(f.finish(a,result(5,2)));
 assert.ok(f.start(b));assert.ok(f.attach(b));
 assert.equal(f.store().reconcileTerminal(),1); // Skip still-running B.
 assert.equal(f.store().reconcileTerminal(),0);
 assert.deepEqual(f.settle(a),receipt(a,1,'AA'));
 f.reopen();
 assert.equal(f.recover(),1); // Active cup flag was disabled when team ledger aborted.
 assert.equal(f.store().reconcileTerminal(),1);
 assert.equal(f.store().reconcileTerminal(),0);
 assert.deepEqual(f.settle(b),receipt(b,2,null,'unresolved','aborted'));
});

test('automatic receipt hooks advance exact finals and mark an abort without manually attaching or settling',t=>{
 const f=fixture(t,{auto:true});
 const a=f.ready(7,1),b=f.ready(3,5);
 assert.ok(f.bind(1,a));assert.ok(f.bind(2,b));
 assert.ok(f.start(a));
 const linked=f.db().prepare('SELECT match_serial FROM clan_cup_binding_v1 WHERE game=1').get().match_serial;
 assert.ok(linked);
 const adv=f.db().prepare(`SELECT a.game,a.match_serial,a.cause,a.settled_at,e.tag AS winner_tag
   FROM clan_cup_advancement_v1 a LEFT JOIN clan_cup_entry_v1 e ON e.entry_order=a.winner_entry
   ORDER BY a.game`);
 assert.deepEqual(adv.all(),[]);
 const confirmed=f.finish(a,result(9,1));
 const settled=[{game:1,match_serial:linked,cause:'time',settled_at:confirmed.playedAt,winner_tag:'DD'}];
 assert.deepEqual(adv.all().map(row=>({...row})),settled);
 f.move(20);
 assert.deepEqual(f.finish(a,result(9,1)),confirmed);
 assert.deepEqual(adv.all().map(row=>({...row})),settled);
 assert.ok(f.start(b));
 assert.equal(f.abort(b).state,'aborted');
 const aborted=adv.all()[1];
 assert.equal(aborted.game,2);
 assert.equal(aborted.cause,'aborted');
 assert.equal(aborted.winner_tag,null);
 assert.equal(f.store().reconcileTerminal(),0);
});

test('signed public view moves confirmed semifinal winners one at a time and then shows champion',t=>{
 const f=fixture(t,{auto:true}),before=f.economy();
 const view=(id=9)=>makeSqliteClanCupProgressStore(f.db(),{
  fail:(status,message)=>{throw Object.assign(Error(message),{status});},
 }).read(id===null?undefined:actor(id)).rounds;
 const state=(game,teams,state='awaiting',winnerTag=null)=>({game,teams,state,winnerTag});
 assert.throws(()=>view(null),/login_required/);
 assert.throws(()=>view(9000),/login_required/);
 assert.deepEqual(view(),[state(1,['AA','DD']),state(2,['BB','CC']),state(3,[null,null])]);
 const a=f.ready(7,1),b=f.ready(3,5); // Actual amber is DD, not the bracket's first tag.
 assert.ok(f.bind(1,a));assert.ok(f.bind(2,b));
 assert.ok(f.start(a));assert.deepEqual(view()[0],state(1,['AA','DD'],'running'));
 assert.ok(f.finish(a,result(9,1)));
 assert.deepEqual(view(),[state(1,['AA','DD'],'won','DD'),state(2,['BB','CC']),state(3,['DD',null])]);
 assert.ok(f.start(b));assert.ok(f.finish(b,result(1,9)));
 assert.deepEqual(view()[2],state(3,['DD','CC']));
 f.cancel(7,a.challengeId);f.cancel(3,b.challengeId);
 const final=f.ready(5,7);
 assert.ok(f.bind(3,final));assert.ok(f.start(final));assert.ok(f.finish(final,result(2,1)));
 f.reopen();
 assert.deepEqual(view()[2],state(3,['DD','CC'],'won','CC'));
 assert.deepEqual(view(1),view(9));
 assert.deepEqual(f.economy(),before);
});

test('draws and technical aborts never populate either final slot',t=>{
 const f=fixture(t,{auto:true}),a=f.ready(1,7),b=f.ready(3,5);
 const view=()=>makeSqliteClanCupProgressStore(f.db(),{fail:(_status,code)=>{throw Error(code);}}).read(actor(3)).rounds;
 assert.ok(f.bind(1,a));assert.ok(f.bind(2,b));
 assert.ok(f.start(a));assert.ok(f.start(b));
 assert.ok(f.finish(a,result(2,2)));assert.ok(f.abort(b));
 assert.deepEqual(view().map(r=>[r.state,r.winnerTag]),[['draw',null],['aborted',null],['awaiting',null]]);
 assert.deepEqual(view()[2].teams,[null,null]);
});

test('cup attempt foundation preserves unresolved and winning legacy receipts and is idempotent',t=>{
 const f=fixture(t,{auto:true}),a=f.ready(1,7),b=f.ready(3,5);
 assert.ok(f.bind(1,a));assert.ok(f.bind(2,b));
 assert.ok(f.start(a));assert.ok(f.start(b));
 assert.ok(f.finish(a,result(3,3)));assert.ok(f.finish(b,result(1,6)));
 const before=f.economy();
 const normalized=sql=>f.db().prepare(sql).all().map(x=>({...x}));
 const originalB=normalized('SELECT game,challenge_id,amber_entry,mint_entry,match_serial,bound_at FROM clan_cup_binding_v1 ORDER BY game');
 const originalR=normalized('SELECT game,match_serial,cause,winner_entry,settled_at FROM clan_cup_advancement_v1 ORDER BY game');
 const migrate=()=>migrateSqliteClanCupAttemptSchema(f.db(),{writeTransaction:f.tx});
 assert.deepEqual(migrate(),{applied:true});
 assert.deepEqual(normalized('SELECT game,challenge_id,amber_entry,mint_entry,match_serial,bound_at FROM clan_cup_attempt_v2 ORDER BY game'),originalB);
 assert.deepEqual(normalized('SELECT game,match_serial,cause,winner_entry,settled_at FROM clan_cup_attempt_receipt_v2 ORDER BY game'),originalR);
 f.reopen(true);
 assert.deepEqual(migrate(),{applied:false});
 assert.deepEqual(normalized('SELECT game,match_serial,cause,winner_entry,settled_at FROM clan_cup_advancement_v1 ORDER BY game'),originalR);
 assert.deepEqual(f.economy(),before);
});

test('cup attempt migration refuses mismatched historic receipt and rolls back the whole copy',t=>{
 const f=fixture(t,{auto:true}),a=f.ready(1,7);
 assert.ok(f.bind(1,a));assert.ok(f.start(a));assert.ok(f.finish(a,result(3,3)));
 f.tx(()=>f.db().exec('UPDATE clan_cup_advancement_v1 SET settled_at=settled_at+1 WHERE game=1'));
 const migrate=()=>migrateSqliteClanCupAttemptSchema(f.db(),{writeTransaction:f.tx});
 assert.throws(migrate,/clan_cup_attempt_migration_invalid/);
 assert.equal(f.db().prepare("SELECT count(*) n FROM sqlite_schema WHERE name='clan_cup_attempt_v2'").get().n,0);
 assert.deepEqual(f.db().prepare('SELECT cause,winner_entry FROM clan_cup_advancement_v1').all().map(x=>({...x})),
  [{cause:'draw',winner_entry:null}]);
 f.tx(()=>f.db().exec('UPDATE clan_cup_advancement_v1 SET settled_at=settled_at-1 WHERE game=1'));
 assert.deepEqual(migrate(),{applied:true});
});

test('replay foundation requires a fresh eligible exact challenge after a durable unresolved attempt',t=>{
 const f=fixture(t,{auto:true}),a=f.ready(1,7),b=f.ready(3,5);
 assert.ok(f.bind(1,a));assert.ok(f.bind(2,b));
 assert.ok(f.start(a));assert.ok(f.start(b));
 assert.ok(f.finish(a,result(2,2)));assert.ok(f.finish(b,result(7,1)));
 f.cancel(1,a.challengeId);f.cancel(3,b.challengeId);
 migrateSqliteClanCupAttemptSchema(f.db(),{writeTransaction:f.tx});
 const gate=makeSqliteClanCupReplayGate(f.db(),{replayRosterTx:f.store().replayRosterTx});
 const ref=(game,challengeId)=>({game,challengeId});
 const can=(game,challenge)=>f.tx(()=>gate.eligibleTx(ref(game,challenge.challengeId)));
 assert.equal(can(1,a),null);
 const same=f.ready(7,1),won=f.ready(3,5);
 assert.throws(()=>gate.eligibleTx(ref(1,same.challengeId)),/transaction_required/);
 assert.equal(can(2,won),null);
 const allowed=can(1,same);
 assert.equal(allowed.attempt,2);
 assert.equal(allowed.previousChallengeId,a.challengeId);
 assert.deepEqual(allowed.players,[7,8,1,2]);
 assert.equal(f.db().prepare('SELECT count(*) n FROM clan_cup_attempt_v2').get().n,2);
 f.cancel(7,same.challengeId);
 assert.equal(can(1,same),null);
});

test('versioned result writer preserves old abort, bounds replay, and advances only the new receipt',t=>{
 const f=fixture(t,{auto:true}),a=f.ready(1,7);
 assert.ok(f.bind(1,a));assert.ok(f.start(a));assert.ok(f.abort(a));
 const query=sql=>f.db().prepare(sql).all().map(x=>({...x}));
 const old=query('SELECT * FROM clan_cup_advancement_v1');
 f.cancel(1,a.challengeId);
 f.reopen(true);
 const progress=()=>makeSqliteClanCupProgressStore(f.db(),{versionedAttempts:true,fail:(_s,e)=>{throw Error(e);}}).read(actor(9)).rounds;
 assert.deepEqual(progress()[0],{game:1,teams:['AA','DD'],state:'aborted',winnerTag:null});
 const replay=f.ready(7,1),ref={game:1,challengeId:replay.challengeId};
 assert.ok(f.tx(()=>f.store().consentEligibilityTx(ref)));
 assert.ok(f.bind(1,replay));assert.ok(f.start(replay));assert.ok(f.finish(replay,result(8,3)));
 assert.deepEqual(progress()[0],{game:1,teams:['AA','DD'],state:'won',winnerTag:'DD'});
 assert.deepEqual(progress()[2].teams,['DD',null]);
 assert.deepEqual(f.settle(a),receipt(a,1,null,'unresolved','aborted'));
 assert.deepEqual(query('SELECT attempt,cause,winner_entry IS NOT NULL AS won FROM clan_cup_attempt_receipt_v2 ORDER BY attempt'),
  [{attempt:1,cause:'aborted',won:0},{attempt:2,cause:'time',won:1}]);
 assert.deepEqual(query('SELECT * FROM clan_cup_advancement_v1'),old);
 f.cancel(7,replay.challengeId);
 const extra=f.ready(1,7);
 assert.equal(f.bind(1,extra),null);
 assert.deepEqual(progress()[2].teams,['DD',null]);
});
