import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {makeSqliteClans} from './clans-sqlite.mjs';
import {makeSqliteClanScrimmage} from './clan-scrimmage-sqlite.mjs';
import {makeSqliteClanTeamRoster} from './clan-team-authority-sqlite.mjs';
import {makeSqliteClanTeamMatchStore} from './clan-team-match-store.mjs';

const names=['AlphaBoss','AlphaMate','BravoBoss','BravoMate','OtherUser'];
const actor=id=>()=>id;
const randomMatch=()=>`clan_${randomBytes(32).toString('hex')}`;
const result=(left=8,right=5)=>({
  cause:'time',winner:left===right?null:left>right?'amber':'mint',
  teams:[{team:'amber',color:'#f6ac63',score:left},{team:'mint',color:'#7df0b6',score:right}],
});

function fixture(t,{makeCupReceipts,makePrepareStart}={}){
  const dir=mkdtempSync(join(tmpdir(),'snake-team-ledger-'));
  const file=join(dir,'history.sqlite');
  let db,clans,scrimmage,roster,store,at=10_000;
  const now=()=>at;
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
    const writeTransaction=fn=>{
      db.exec('BEGIN IMMEDIATE');
      try{const value=fn();db.exec('COMMIT');return value;}
      catch(error){db.exec('ROLLBACK');throw error;}
    };
    clans=makeSqliteClans(db,{now,fail,writeTransaction});
    scrimmage=makeSqliteClanScrimmage(db,{now,fail,writeTransaction});
    roster=makeSqliteClanTeamRoster(db,{now});
    store=makeSqliteClanTeamMatchStore(db,{clock:now,writeTransaction,readRoster:roster,
      cupReceipts:makeCupReceipts?.(db)??null,prepareStartTx:makePrepareStart?.(db,ms=>{at+=ms;})??null});
  }
  open();
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
  function add(owner,member){
    clans.mutate('invite',actor(owner),{username:names[member-1]});
    const {id}=clans.read(actor(member)).invites[0];
    clans.mutate('accept',actor(member),{id});
  }
  clans.mutate('create',actor(1),{name:'Alpha clan',tag:'AA'});
  clans.mutate('create',actor(3),{name:'Bravo clan',tag:'BB'});
  add(1,2);add(3,4);
  return {
    add,now,move:ms=>{at+=ms;},
    db:()=>db,store:()=>store,roster:id=>roster(id),
    reopen(){db.close();open();},
    remove(){clans.mutate('remove',actor(1),{tag:'AA',username:'AlphaMate'});},
    cancel(id){scrimmage.mutate('cancel',actor(1),{id});},
    ready(){
      const {id}=scrimmage.mutate('create',actor(1),{opponentTag:'BB',first:'AlphaMate',second:'AlphaBoss'}).challenge;
      scrimmage.mutate('accept',actor(3),{id,first:'BravoMate',second:'BravoBoss'});
      const {teams}=roster(1);
      return {challengeId:id,matchId:randomMatch(),teams};
    },
    economy:()=>({
      accounts:db.prepare('SELECT id,balance FROM accounts ORDER BY id').all(),
      ordinary:db.prepare('SELECT action_key,delta FROM ledger ORDER BY action_key').all(),
    }),
  };
}

test('one durable match per challenge, exact frozen current seats, no identity in participant history',t=>{
  const f=fixture(t),s=f.store(),before=f.economy(),proposal=f.ready();
  const {challengeId,matchId,teams}=proposal;
  assert.equal(s.readOwn(1),null);
  assert.throws(()=>s.readOwn('1'),/invalid_clan_team_match/);
  assert.equal(s.start({...proposal,teams:[...teams].reverse()}),null);
  const spoofed=structuredClone(teams);spoofed[1].players[1].nick='Unverified';
  assert.equal(s.start({...proposal,teams:spoofed}),null);
  const duplicate=structuredClone(teams);duplicate[1].players[1].accountId=teams[0].players[0].accountId;
  assert.throws(()=>s.start({...proposal,teams:duplicate}),/invalid_clan_team_match/);
  const canonical=teams.map(({clanId,players})=>({clanId:String(clanId),players:[...players].reverse()}));
  assert.deepEqual(s.start({...proposal,teams:canonical}),{state:'running',challengeId,matchId});
  assert.equal(s.recoverAbandoned(),0);
  assert.equal(s.start(proposal),null);
  assert.equal(s.start({...proposal,matchId:randomMatch()}),null);
  assert.deepEqual(s.readOwn(1),{state:'running',challengeId,matchId,team:'amber',startedAt:f.now()});
  assert.deepEqual(s.readOwn(3),{state:'running',challengeId,matchId,team:'mint',startedAt:f.now()});
  assert.equal(s.readOwn(5),null);
  assert.equal(f.db().prepare('SELECT count(*) n FROM clan_team_match_seat_v1').get().n,4);
  f.cancel(challengeId); // Already started: roster deletion cannot alter the accepted game.
  const second=f.ready();
  assert.equal(s.start({...second,matchId}),null);
  assert.equal(s.start(second),null); // A different challenge cannot reserve a running seat.
  assert.throws(()=>s.finish({matchId,result:{...result(),winner:'mint'}}),/invalid_clan_team_match/);
  assert.throws(()=>s.finish({matchId,result:{...result(),balance:888}}),/invalid_clan_team_match/);
  assert.equal(s.finish({matchId:randomMatch(),result:result()}),null);
  f.move(20);
  const confirmed=s.finish({matchId,result:result()});
  assert.deepEqual(confirmed,{state:'finished',challengeId,matchId,playedAt:f.now(),result:result()});
  const winning=s.readOwn(2),losing=s.readOwn(4);
  assert.deepEqual(winning,{...confirmed,team:'amber',result:{...result(),outcome:'win'}});
  assert.deepEqual(losing,{...confirmed,team:'mint',result:{...result(),outcome:'loss'}});
  assert.equal(s.readOwn(5),null);
  for(const name of names)assert.equal(JSON.stringify(winning).includes(name),false);
  assert.doesNotMatch(JSON.stringify(losing),/clanId|accountId|owner|slot/i);
  assert.equal(s.start(proposal),null);
  assert.deepEqual(s.finish({matchId,result:result()}),confirmed);
  assert.equal(s.finish({matchId,result:result(9,4)}),null);
  assert.equal(s.abort({matchId}),null);
  f.reopen();
  const restored=f.store();
  assert.equal(restored.recoverAbandoned(),0);
  assert.deepEqual(restored.readOwn(2),winning);
  assert.deepEqual(restored.finish({matchId,result:result()}),confirmed);
  assert.equal(restored.start(proposal),null);
  assert.deepEqual(restored.start(second),{state:'running',challengeId:second.challengeId,matchId:second.matchId});
  assert.equal(restored.finish({matchId:second.matchId,result:result(4,4)}).result.winner,null);
  assert.equal(restored.readOwn(2).result.outcome,'draw');
  assert.equal(restored.readOwn(2).matchId,second.matchId); // New serial wins even at identical wall time.
  assert.deepEqual(f.economy(),before);
});

test('restart aborts earlier owner without scores or victory; same owner was not recovered',t=>{
  const f=fixture(t),s=f.store(),p=f.ready(),before=f.economy();
  assert.ok(s.start(p));
  assert.equal(s.recoverAbandoned(),0);
  assert.equal(s.readOwn(1).state,'running');
  f.reopen();
  const newStore=f.store();
  assert.equal(newStore.finish({matchId:p.matchId,result:result()}),null);
  assert.equal(newStore.abort({matchId:p.matchId}),null);
  f.move(37);
  assert.equal(newStore.recoverAbandoned(),1);
  assert.equal(newStore.recoverAbandoned(),0);
  const terminal={state:'aborted',challengeId:p.challengeId,matchId:p.matchId,playedAt:f.now()};
  assert.deepEqual(newStore.readOwn(3),{...terminal,team:'mint'});
  f.move(100);
  assert.deepEqual(newStore.abort({matchId:p.matchId}),terminal);
  assert.equal(newStore.finish({matchId:p.matchId,result:result()}),null);
  assert.equal(newStore.start(p),null);
  f.cancel(p.challengeId);
  const next=f.ready();
  assert.ok(newStore.start(next));
  assert.equal(newStore.abort({matchId:next.matchId}).state,'aborted');
  assert.deepEqual(f.economy(),before);
});

test('actual SQLite authority rejects same-ms roster replacement, timeout, and canceled holds',t=>{
  const f=fixture(t),s=f.store();
  const first=f.ready();
  const prior=f.db().prepare('SELECT joined_at FROM clan_members_v1 WHERE account_id=2').get().joined_at;
  f.remove();f.add(1,2);
  assert.equal(f.db().prepare('SELECT joined_at FROM clan_members_v1 WHERE account_id=2').get().joined_at,prior);
  assert.equal(s.start(first),null);
  assert.equal(s.readOwn(1),null);
  f.cancel(first.challengeId);
  const second=f.ready();
  f.move(f.roster(1).expiresAt-f.now()); // Exact expiry is unavailable.
  assert.equal(s.start(second),null);
  const third=f.ready();
  f.cancel(third.challengeId);
  assert.equal(s.start(third),null);
  assert.equal(f.db().prepare('SELECT count(*) n FROM clan_team_match_v1').get().n,0);
});

test('seat write errors roll back the consumed marker and partial roster atomically',t=>{
  const f=fixture(t),s=f.store(),p=f.ready();
  f.db().exec(`CREATE TEMP TRIGGER fixture_fail_last_seat BEFORE INSERT ON clan_team_match_seat_v1
    WHEN NEW.team='mint' AND NEW.position=1 BEGIN SELECT RAISE(ABORT,'fixture seat write interrupted'); END`);
  assert.throws(()=>s.start(p),/fixture seat write interrupted/);
  assert.equal(f.db().prepare('SELECT count(*) n FROM clan_team_match_v1').get().n,0);
  assert.equal(f.db().prepare('SELECT count(*) n FROM clan_team_match_seat_v1').get().n,0);
  f.db().exec('DROP TRIGGER fixture_fail_last_seat');
  assert.ok(s.start(p));
  assert.equal(f.db().prepare('SELECT count(*) n FROM clan_team_match_seat_v1').get().n,4);
});

function cupHookFixture(t){
  const bound=new Set(),calls=[];
  let interrupt=null;
  const f=fixture(t,{makeCupReceipts(db){
    db.exec(`CREATE TABLE IF NOT EXISTS fixture_cup_receipt(
      match_id TEXT NOT NULL, transition TEXT NOT NULL, observed_state TEXT NOT NULL,
      PRIMARY KEY(match_id,transition)) STRICT`);
    let match;
    const receipt=db.prepare('INSERT INTO fixture_cup_receipt VALUES(?,?,?)');
    function record(transition,scope){
      assert.deepEqual(Object.keys(scope).sort(),['challengeId','matchId']);
      const {challengeId,matchId}=scope;
      calls.push({transition,challengeId,matchId});
      if(!bound.has(challengeId))return null;
      match??=db.prepare(`SELECT match_id,challenge_id,state,result_json,(SELECT count(*)
        FROM clan_team_match_seat_v1 s WHERE s.match_serial=m.serial) AS seats
        FROM clan_team_match_v1 m WHERE match_id=?`);
      const row=match.get(matchId);
      assert.equal(row.challenge_id,challengeId);
      assert.equal(row.seats,4);
      if(transition==='attach')assert.equal(row.state,'running');
      else{
        assert(['aborted','finished'].includes(row.state));
        if(row.state==='finished')assert.deepEqual(JSON.parse(row.result_json).teams.map(x=>x.score),[8,5]);
        else assert.equal(row.result_json,null);
      }
      receipt.run(matchId,transition,row.state);
      if(interrupt===transition)throw Error('fixture cup '+transition+' interrupted');
      if(interrupt==='promise:'+transition)return Promise.resolve({matchId});
      return {matchId};
    }
    return {attachMatchTx:scope=>record('attach',scope),settleMatchTx:scope=>record('settle',scope)};
  }});
  return {f,bound,calls,fail(stage){interrupt=stage;},
    rows(){return f.db().prepare('SELECT match_id,transition,observed_state FROM fixture_cup_receipt ORDER BY rowid').all().map(row=>({...row}));}};
}

test('cup attachment and final receipt share the authoritative game transaction, never exact replays',t=>{
  const cup=cupHookFixture(t),{f,bound}=cup,s=f.store(),before=f.economy(),proposal=f.ready();
  const {challengeId,matchId}=proposal;
  bound.add(challengeId);
  cup.fail('attach');
  assert.throws(()=>s.start(proposal),/fixture cup attach interrupted/);
  assert.equal(s.readOwn(1),null);
  assert.equal(f.db().prepare('SELECT count(*) n FROM clan_team_match_seat_v1').get().n,0);
  assert.deepEqual(cup.rows(),[]);
  cup.fail('promise:attach');
  assert.throws(()=>s.start(proposal),/clan_team_cup_hook_must_be_synchronous/);
  assert.equal(s.readOwn(1),null);
  assert.deepEqual(cup.rows(),[]);
  cup.fail(null);
  assert.deepEqual(s.start(proposal),{state:'running',challengeId,matchId});
  assert.equal(s.start(proposal),null);
  assert.deepEqual(cup.rows(),[{match_id:matchId,transition:'attach',observed_state:'running'}]);
  cup.fail('settle');
  assert.throws(()=>s.finish({matchId,result:result()}),/fixture cup settle interrupted/);
  assert.equal(s.readOwn(1).state,'running');
  assert.equal(f.db().prepare('SELECT result_json FROM clan_team_match_v1 WHERE match_id=?').get(matchId).result_json,null);
  assert.equal(cup.rows().length,1);
  cup.fail(null);
  const finished=s.finish({matchId,result:result()});
  assert.equal(finished.state,'finished');
  const settledCalls=cup.calls.length;
  assert.deepEqual(s.finish({matchId,result:result()}),finished);
  assert.equal(s.finish({matchId,result:result(9,4)}),null);
  assert.equal(s.abort({matchId}),null);
  assert.equal(cup.calls.length,settledCalls);
  f.reopen();
  assert.deepEqual(f.store().finish({matchId,result:result()}),finished);
  assert.equal(cup.calls.length,settledCalls);
  assert.deepEqual(cup.rows(),[
    {match_id:matchId,transition:'attach',observed_state:'running'},
    {match_id:matchId,transition:'settle',observed_state:'finished'},
  ]);
  assert.deepEqual(f.economy(),before);
});

test('technical abort and owner recovery settle only the exact affected bound match once',t=>{
  const cup=cupHookFixture(t),{f,bound}=cup,s=f.store(),a=f.ready();
  bound.add(a.challengeId);
  assert.ok(s.start(a));
  cup.fail('settle');
  assert.throws(()=>s.abort({matchId:a.matchId}),/fixture cup settle interrupted/);
  assert.equal(s.readOwn(1).state,'running');
  assert.equal(cup.rows().length,1);
  cup.fail(null);
  const aborted=s.abort({matchId:a.matchId});
  assert.equal(aborted.state,'aborted');
  assert.deepEqual(s.abort({matchId:a.matchId}),aborted);
  assert.equal(s.finish({matchId:a.matchId,result:result()}),null);
  f.cancel(a.challengeId);
  const b=f.ready();bound.add(b.challengeId);
  assert.ok(s.start(b));
  const beforeRecovery=cup.calls.length;
  assert.equal(s.recoverAbandoned(),0);
  assert.equal(cup.calls.length,beforeRecovery);
  f.reopen();
  const recovered=f.store();
  cup.fail('settle');
  assert.throws(()=>recovered.recoverAbandoned(),/fixture cup settle interrupted/);
  assert.equal(recovered.readOwn(1).state,'running');
  assert.equal(cup.rows().length,3);
  cup.fail(null);
  assert.equal(recovered.recoverAbandoned(),1);
  assert.equal(recovered.readOwn(1).state,'aborted');
  const settled=cup.calls.length;
  assert.equal(recovered.recoverAbandoned(),0);
  assert.equal(cup.calls.length,settled);
  assert.deepEqual(cup.rows(),[
    {match_id:a.matchId,transition:'attach',observed_state:'running'},
    {match_id:a.matchId,transition:'settle',observed_state:'aborted'},
    {match_id:b.matchId,transition:'attach',observed_state:'running'},
    {match_id:b.matchId,transition:'settle',observed_state:'aborted'},
  ]);
});

test('enabled cup hook leaves unrelated friendly matches unchanged when the challenge has no binding',t=>{
  const cup=cupHookFixture(t),{f}=cup,s=f.store(),before=f.economy(),proposal=f.ready();
  assert.deepEqual(s.start(proposal),{state:'running',challengeId:proposal.challengeId,matchId:proposal.matchId});
  assert.deepEqual(s.finish({matchId:proposal.matchId,result:result()}),{
    state:'finished',challengeId:proposal.challengeId,matchId:proposal.matchId,playedAt:f.now(),result:result(),
  });
  assert.equal(cup.calls.length,2);
  assert.deepEqual(cup.rows(),[]);
  assert.deepEqual(f.economy(),before);
});


test('start gate sees only eligible exact roster, guards friendly and cup choices, and rolls back denial/staging failures',t=>{
  const calls=[];
  let action='deny';
  const f=fixture(t,{makePrepareStart(db,advance){
    db.exec(`CREATE TABLE IF NOT EXISTS clan_cup_binding_v1(
      game INTEGER PRIMARY KEY,challenge_id TEXT NOT NULL UNIQUE,
      match_serial INTEGER UNIQUE,bound_at INTEGER NOT NULL) STRICT`);
    const reserve=db.prepare('INSERT INTO clan_cup_binding_v1(game,challenge_id,bound_at) VALUES(?,?,?)');
    return data=>{
      assert.equal(db.isTransaction,true);
      assert.ok(Object.isFrozen(data)&&Object.isFrozen(data.teams[0].players)&&Object.isFrozen(data.teams[0].players[0]));
      assert.equal(typeof data.teams[0].clanId,'string');
      calls.push(data);
      if(data.cupGame===null)return false;
      advance(1);
      reserve.run(data.cupGame,data.challengeId,f.now());
      if(action==='throw')throw Error('fixture binding rejected');
      if(action==='async')return Promise.resolve(true);
      if(action==='bad')return 1;
      return action==='allow';
    };
  },makeCupReceipts(db){
    return {attachMatchTx({challengeId,matchId}){
      const lock=db.prepare('SELECT * FROM clan_cup_binding_v1 WHERE challenge_id=?').get(challengeId);
      const match=db.prepare('SELECT * FROM clan_team_match_v1 WHERE match_id=?').get(matchId);
      assert.ok(match.started_at>=lock.bound_at);
      db.prepare('UPDATE clan_cup_binding_v1 SET match_serial=? WHERE challenge_id=?').run(match.serial,challengeId);
    },settleMatchTx(){return null;}};
  }});
  const s=f.store(),p=f.ready(),c={...p,cupGame:2};
  const counts=()=>['clan_cup_binding_v1','clan_team_match_v1','clan_team_match_seat_v1'].map(
    table=>f.db().prepare('SELECT count(*) n FROM '+table).get().n);
  const spoofed=structuredClone(c);spoofed.teams[0].players[0].nick='Unverified';
  assert.equal(s.start(spoofed),null);
  for(const cupGame of [null,0,4,'2',2.1])assert.throws(()=>s.start({...p,cupGame}),/invalid_clan_team_match/);
  assert.deepEqual(calls,[]);
  assert.equal(s.start(p),null);
  assert.equal(calls[0].cupGame,null); // A started friendly lobby cannot bypass preparation.
  assert.equal(s.start(c),null);
  assert.deepEqual(counts(),[0,0,0]); // Gate staged a reservation before it denied: rollback.
  for(const [stage,error] of [['throw',/fixture binding rejected/],['async',/clan_team_cup_hook_must_be_synchronous/],
    ['bad',/invalid_clan_team_start_decision/]]){
    action=stage;
    assert.throws(()=>s.start(c),error);
    assert.deepEqual(counts(),[0,0,0]);
  }
  action='allow';
  f.db().exec(`CREATE TEMP TRIGGER fixture_fail_last_seat BEFORE INSERT ON clan_team_match_seat_v1
    WHEN NEW.team='mint' AND NEW.position=1 BEGIN SELECT RAISE(FAIL,'fixture seat write interrupted'); END`);
  assert.throws(()=>s.start(c),/fixture seat write interrupted/);
  assert.deepEqual(counts(),[0,0,0]);
  f.db().exec('DROP TRIGGER fixture_fail_last_seat');
  assert.deepEqual(s.start(c),{state:'running',challengeId:p.challengeId,matchId:p.matchId});
  assert.deepEqual(counts(),[1,1,4]);
  assert.equal(s.readOwn(1).cupGame,2);
  assert.ok(s.finish({matchId:p.matchId,result:result()}));
  f.reopen();
  assert.equal(f.store().readOwn(1).cupGame,2);
  assert.equal(f.store().readOwn(1).state,'finished');
  assert.equal(f.store().readOwn(5),null);
});

test('team store without cup start opt-in rejects a supplied cup slot and keeps the ordinary shape',t=>{
  const f=fixture(t),s=f.store(),p=f.ready();
  assert.throws(()=>s.start({...p,cupGame:2}),/invalid_clan_team_match/);
  assert.equal(s.readOwn(1),null);
  assert.ok(s.start(p));
  assert.equal(Object.hasOwn(s.readOwn(1),'cupGame'),false);
});
