import assert from 'node:assert/strict';
import test from 'node:test';
import {RANKED_RULES,findRankedOpponent,makeRankedDuel,rankedCalibration,
  rankedMmrSettlement,rankedSearchWindow,stepRankedDuel} from '../ranked-policy.mjs';

const A=13,B=42;
const active=(ratingA=1_000,ratingB=1_000)=>makeRankedDuel({now:100,players:[
  {accountId:B,rating:ratingB,revision:7},{accountId:A,rating:ratingA,revision:4},
]});
const player=(accountId,alive,score)=>({accountId,alive,score});
const physical=(aliveA,aliveB,scoreA=0,scoreB=0,timerExpired=false)=>({timerExpired,
  players:[player(B,aliveB,scoreB),player(A,aliveA,scoreA)],
});
const presence=(accountId,connected)=>({accountId,connected});
const step=(s,now,event={})=>stepRankedDuel(s,{now,...event});
const assertResult=(state,kind,cause,winnerAccountId=null)=>{
  assert.deepEqual(state.result,{kind,cause,winnerAccountId});
};

test('ranked rules pin Night, readiness, active time and initial fairness parameters',()=>{
  assert.equal(RANKED_RULES.version,'ranked-duel-v1');
  assert.equal(RANKED_RULES.arena,'night');
  assert.deepEqual([RANKED_RULES.eligiblePriorMatches,RANKED_RULES.readyMs,RANKED_RULES.countdownMs,
    RANKED_RULES.activeGameMs,RANKED_RULES.reconnectMs],[10,10_000,3_000,60_000,15_000]);
  assert.deepEqual([RANKED_RULES.initialMmr,RANKED_RULES.k,RANKED_RULES.calibrationMatches],[1000,24,10]);
  assert.equal(rankedCalibration(0),true);
  assert.equal(rankedCalibration(9),true);
  assert.equal(rankedCalibration(10),false);
  assert.equal(rankedCalibration(20),false);
  assert.throws(()=>rankedCalibration(-1),/invalid_ranked_match_count/);
});

test('authoritative elimination outranks score; simultaneous death and equal timed score are different draws',()=>{
  const state=active();
  assert.equal(step(state,102,{physical:physical(true,true,18,5)}).result,null);
  assertResult(step(state,110,{physical:physical(false,true,98,1,true)}),'rated','eliminated',B);
  assertResult(step(state,110,{physical:physical(true,false,0,1)}),'rated','eliminated',A);
  assertResult(step(state,110,{physical:physical(false,false,99,1,true)}),'rated','simultaneous_death');
  assertResult(step(state,110,{physical:physical(true,true,15,12,true)}),'rated','time',A);
  assertResult(step(state,110,{physical:physical(true,true,1,12,true)}),'rated','time',B);
  assertResult(step(state,110,{physical:physical(true,true,4,4,true)}),'rated','time');
  assert.equal(state.result,null);
});

test('validated physical finish at the decisive deadline wins, but late physics does not rewrite an earlier deadline',()=>{
  const s=step(active(),200,{presence:[presence(A,false)]});
  assert.equal(step(s,15_199).result,null);
  assertResult(step(s,15_200,{physical:physical(true,false)}),'rated','eliminated',A);
  assertResult(step(s,15_201,{physical:physical(true,false)}),'rated','forfeit_disconnect',B);
  const end=step(s,15_200);
  assertResult(end,'rated','forfeit_disconnect',B);
  assert.equal(step(end,15_252,{physical:physical(true,false),leaveAccountId:B}),end);
});

test('repeat absence keeps the original deadline, reconnect inside can resume but reconnect at expiry cannot',()=>{
  const started=active();
  const gone=step(started,200,{presence:[presence(A,false)]});
  const repeat=step(gone,7_000,{presence:[presence(A,false)]});
  assert.equal(repeat.players[0].disconnectedAt,200);
  const returned=step(repeat,15_199,{presence:[presence(A,true)]});
  assert.equal(returned.result,null);
  assert.equal(returned.players[0].disconnectedAt,null);
  const goneAgain=step(returned,15_200,{presence:[presence(A,false)]});
  assert.equal(goneAgain.players[0].disconnectedAt,15_200);
  assert.equal(step(goneAgain,30_199).result,null);
  assertResult(step(goneAgain,30_200),'rated','forfeit_disconnect',B);
  assertResult(step(repeat,15_200,{presence:[presence(A,true)]}),'rated','forfeit_disconnect',B);
  assert.equal(started.players[0].disconnectedAt,null);
});

test('double offline holds until both deadlines; a peer returning in its window may win',()=>{
  const gap=step(step(active(),200,{presence:[presence(A,false)]}),5_200,{presence:[presence(B,false)]});
  const early=step(gap,15_200);
  assert.equal(early.result,null);
  assert.equal(step(early,20_199).result,null);
  const expired=step(early,20_200);
  assertResult(expired,'void','double_disconnect_void');
  assert.equal(rankedMmrSettlement(expired),null);
  assertResult(step(early,20_199,{presence:[presence(B,true)]}),'rated','forfeit_disconnect',B);
  assertResult(step(early,20_200,{presence:[presence(B,true)]}),'void','double_disconnect_void');
  assertResult(step(early,20_200,{physical:physical(false,true)}),'rated','eliminated',B);
  assertResult(step(early,20_201,{physical:physical(false,true)}),'void','double_disconnect_void');
});

test('same-clock presence batch avoids inventing a winner; explicit validated leave is immediate',()=>{
  const gone=step(active(),200,{presence:[presence(A,false)]});
  const both=step(gone,15_200,{presence:[presence(B,false)]});
  assert.equal(both.result,null);
  assertResult(step(both,30_200),'void','double_disconnect_void');
  assertResult(step(active(),200,{leaveAccountId:B}),'rated','forfeit_leave',A);
  assertResult(step(active(),200,{leaveAccountId:A,physical:physical(true,false)}),'rated','eliminated',A);
  assert.throws(()=>step(active(),200,{leaveAccountId:999}),/invalid_ranked_leave/);
});

test('loss of authority aborts an uncommitted outcome without returning rating or wallet changes',()=>{
  const started=active();
  const stopped=step(started,310,{authorityLost:true,physical:physical(true,false)});
  assertResult(stopped,'aborted','technical_abort');
  assert.equal(rankedMmrSettlement(stopped),null);
  assert.equal(rankedMmrSettlement(started),null);
  assert.equal(step(stopped,400,{physical:physical(false,true)}),stopped);
});

test('Elo stays zero-sum with canonical ordering, exact revisions, calibration and rating extremes',()=>{
  const draw=step(active(),130,{physical:physical(true,true,4,4,true)});
  const zero=rankedMmrSettlement(draw);
  assert.deepEqual(zero.map(x=>x.delta),[0,0]); // No negative-zero second delta.
  const equalWin=rankedMmrSettlement(step(active(),130,{physical:physical(true,false)}));
  assert.deepEqual(equalWin,[
    {accountId:A,revisionBefore:4,revisionAfter:5,ratingBefore:1_000,ratingAfter:1_012,delta:12},
    {accountId:B,revisionBefore:7,revisionAfter:8,ratingBefore:1_000,ratingAfter:988,delta:-12},
  ]);
  const weaker=active(900,1_100);
  const outcomes=[
    [physical(true,false),[18,-18]],
    [physical(false,true),[-6,6]],
    [physical(false,false),[6,-6]],
  ];
  for(const [observation,delta] of outcomes){
    const changes=rankedMmrSettlement(step(weaker,130,{physical:observation}));
    assert.deepEqual(changes.map(x=>x.delta),delta);
    assert.deepEqual(changes.map(x=>x.accountId),[A,B]);
    assert.equal(changes[0].ratingAfter+changes[1].ratingAfter,2_000);
    assert.ok(Object.isFrozen(changes)&&changes.every(Object.isFrozen));
  }
  const ceiling=active(Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER);
  assert.throws(()=>rankedMmrSettlement(step(ceiling,130,{physical:physical(true,false)})),/ranked_rating_overflow/);
});

test('search expands on exact boundaries and exposes a choice without changing the mode',()=>{
  for(const [ms,range,offerQuickChoice] of [[0,100,false],[14_999,100,false],[15_000,150,false],
    [89_999,350,false],[90_000,400,true],[330_000,400,true]]){
    assert.deepEqual(rankedSearchWindow(ms),{range,offerQuickChoice});
  }
  assert.throws(()=>rankedSearchWindow(10.2),/invalid_ranked_wait/);
});

test('search uses the earliest mutually suitable ticket, deterministic tie break and never pairs self',()=>{
  const ticket=(accountId,rating,enqueuedAt)=>({accountId,rating,enqueuedAt});
  const now=150_000,subject=ticket(A,1_000,55_000);
  const oldOutOfRange=ticket(3,1_401,1_000);
  const veryNew=ticket(4,1_270,149_000);
  const early=ticket(9,1_350,40_000),sameTimeSmallerId=ticket(5,850,40_000);
  const newer=ticket(2,1_040,55_000);
  assert.deepEqual(findRankedOpponent(subject,[subject,newer,oldOutOfRange,veryNew,early],now),early);
  assert.deepEqual(findRankedOpponent(subject,[early,newer,sameTimeSmallerId],now),sameTimeSmallerId);
  assert.deepEqual(findRankedOpponent(subject,[sameTimeSmallerId,early],now),sameTimeSmallerId);
  assert.equal(findRankedOpponent(subject,[subject,oldOutOfRange,veryNew],now),null);
  assert.throws(()=>findRankedOpponent(subject,[early,early],now),/invalid_ranked_ticket/);
  assert.throws(()=>findRankedOpponent(subject,[ticket(7,1_000,now+1)],now),/invalid_ranked_ticket/);
});

test('invalid rosters, foreign/duplicate observations and out-of-order time fail closed',()=>{
  const p={accountId:A,rating:900,revision:0};
  assert.throws(()=>makeRankedDuel({now:0,players:[p,p]}),/duplicate_ranked_account/);
  assert.throws(()=>makeRankedDuel({now:0,players:Array(2)}),/invalid_ranked_player/);
  const state=active();
  const copy=JSON.parse(JSON.stringify(state));
  assert.equal(step(copy,130).result,null);
  assert.throws(()=>step(state,99),/invalid_ranked_time/);
  assert.throws(()=>step(state,110,{presence:[presence(B,false),presence(B,true)]}),/invalid_ranked_presence/);
  assert.throws(()=>step(state,110,{presence:[presence(99,false)]}),/invalid_ranked_presence/);
  assert.throws(()=>step(state,110,{physical:{timerExpired:true,players:[player(A,true,4),player(A,true,4)]}}),/invalid_ranked_observation/);
  assert.throws(()=>step(state,110,{physical:{timerExpired:true,players:[player(A,true,4),player(B,true,-1)]}}),/invalid_ranked_observation/);
  assert.throws(()=>step(state,110,{winnerAccountId:A}),/invalid_ranked_event/);
});
