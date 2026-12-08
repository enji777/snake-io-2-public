import test from 'node:test';
import assert from 'node:assert/strict';
import {createRankedReadyQueue} from '../ranked-ready-queue.mjs';
import {makeRankedPlayRuntime,RANKED_PLAY_TICK_MS} from '../ranked-play-runtime.mjs';
import {RANKED_COUNTDOWN_TICKS} from '../ranked-simulation.mjs';

const flush=()=>new Promise(resolve=>setImmediate(resolve));
const tester=(accountId,rating=1000,revision=0)=>({accountId,rating,revision,eligiblePriorMatches:10,allowed:true});
function rig(t,{ledger,options}={}){
 let at=100,cycle,stops=0,tickets=0;
 const defaultLedger=memoryLedger();
 const runtime=makeRankedPlayRuntime({ledger:ledger??defaultLedger,seasonId:'test-season',now:()=>at,
  makeSeed:()=>81,schedule(fn,delay){assert.equal(delay,1000/25);cycle=fn;return 'one timer';},
  cancel(which){assert.equal(which,'one timer');stops++;},
  ...options});
 t.after(()=>runtime.close());
 function tick(delta=RANKED_PLAY_TICK_MS){at+=delta;cycle();}
 function pair(a=11,b=12){
  const prefix=String(++tickets);
  const queue=createRankedReadyQueue({now:()=>at,makeId:()=>prefix});
  assert.equal(queue.enqueue(tester(a)).outcome,'enrolled');
  assert.equal(queue.enqueue(tester(b)).outcome,'enrolled');
  assert.equal(queue.tick(),1);
  const proposalId=queue.read(a).proposalId;
  assert.equal(queue.accept(a,proposalId).outcome,'ready');
  const {handoff}=queue.accept(b,proposalId);
  return {queue,handoff,matchId:'rank_'+proposalId,identities:handoff.players.map(({accountId})=>
   ({accountId,name:'Snake '+accountId,cookie:'internal-never-exposed'}))};
 }
 const start=p=>runtime.start(p.handoff,{queue:p.queue,identities:p.identities});
 return {runtime,tick,pair,start,ledger:defaultLedger,stops:()=>stops};
}
function memoryLedger({startReply,settleReply,readReply}={}){
 const byMatch=new Map(),count={start:0,settle:0,read:0},writes=[];
 return {
  count,writes,byMatch,
  async start({matchId,seasonId,accountIds}){
   count.start++;
   const row={matchId,seasonId,state:'started',players:accountIds.map(accountId=>({accountId,rating:1000,revision:0,delta:null}))};
   byMatch.set(matchId,row);
   return startReply?startReply(row,count.start):row;
  },
  async settle(matchId,result,receiptDigest){
   writes.push({matchId,result,receiptDigest});count.settle++;
   const before=byMatch.get(matchId);
   const winner=result.winnerAccountId;
   const row={...before,state:result.kind,cause:result.cause,winnerAccountId:winner,receiptDigest,
    players:before.players.map((p,i)=>({...p,delta:result.kind==='rated'?
      (winner===null?0:winner===before.players[i].accountId?12:-12):null}))};
   if(settleReply)return settleReply(row,count.settle,()=>byMatch.set(matchId,row));
   byMatch.set(matchId,row);
   return row;
  },
  async read(id){
   count.read++;
   const row=byMatch.get(id);
   return readReply?readReply(row,count.read):row;
  },
 };
}

function advanceToActive(r){
 for(let i=0;i<RANKED_COUNTDOWN_TICKS;i++)r.tick();
}
function subscribe(r,id,track=[]){
 const drop=r.runtime.subscribe(id,frame=>track.push(frame));
 assert.equal(typeof drop,'function');
 return {drop,track};
}

test('live two-seat cadence excludes strangers; overlapping stream, authenticated steering and durable surrender',async t=>{
 const r=rig(t),p=r.pair(),{runtime}=r;
 const one=subscribe(r,11),old=subscribe(r,12),peer=subscribe(r,12),stranger=subscribe(r,999);
 const started=await r.start(p);
 assert.equal(started.state,'running');
 assert.equal(started.snapshot.phase,'countdown');
 assert.equal(started.snapshot.countdownTicksLeft,75);
 assert.equal(started.snapshot.players.length,2);
 assert.equal('accountId' in started.snapshot.players[0],false);
 assert.equal(JSON.stringify(started).includes('internal-never-exposed'),false);
 assert.equal('result' in started.snapshot,false);
 assert.equal(p.queue.read(11).state,'handoff');
 assert.equal(runtime.input(11,p.matchId,{seq:1,angle:0}), 'disabled');
 old.drop();old.drop();
 advanceToActive(r);
 const active=runtime.view(11);
 assert.equal(active.snapshot.phase,'active');
 assert.equal(active.snapshot.activeTicks,0);
 assert.equal(active.snapshot.tick,0);
 assert.equal(runtime.input(999,p.matchId,{seq:1,angle:0}),'match_mismatch');
 assert.equal(runtime.input(11,'rank_'+'9'.repeat(64),{seq:1,angle:0}),'match_mismatch');
 assert.equal(runtime.input(11,p.matchId,{seq:1,angle:0,boost:true}),'invalid');
 assert.equal(runtime.input(11,p.matchId,{seq:1,angle:Math.PI/2}),'ok');
 assert.equal(runtime.input(11,p.matchId,{seq:1,angle:0}),'stale');
 assert.equal(runtime.input(12,p.matchId,{seq:1,angle:-Math.PI/2}),'ok');
 r.tick();
 assert.deepEqual(runtime.view(11).snapshot.players.map(x=>x.ack),[1,1]);
 assert.equal(runtime.view(11).snapshot.activeTicks,1);
 assert.equal(runtime.view(11).snapshot.tick,1);
 assert.equal(runtime.leave(999,p.matchId),'match_mismatch');
 assert.equal(runtime.leave(11,p.matchId),'ok');
 assert.equal(runtime.leave(12,p.matchId),'disabled');
 r.tick();
 assert.equal(runtime.view(11).state,'settling');
 assert.equal(runtime.view(11).result,undefined);
 assert.equal(runtime.view(12).state,'settling');
 assert.equal(p.queue.read(12).state,'handoff');
 r.tick();await flush();
 assert.deepEqual(runtime.view(11).result,{outcome:'loss',cause:'forfeit_leave',delta:-12,ratingAfter:988});
 assert.deepEqual(runtime.view(12).result,{outcome:'win',cause:'forfeit_leave',delta:12,ratingAfter:1012});
 assert.equal(p.queue.read(11).state,'idle');
 assert.equal(r.ledger.count.settle,1);
 assert.equal(old.track.some(view=>view.snapshot?.phase==='active'),false);
 assert.equal(one.track.some(view=>view.state==='settling'),true);
 assert.equal(peer.track.at(-1).state,'confirmed');
 assert.deepEqual(stranger.track,[{state:'idle'}]);
 runtime.close();runtime.close();
 assert.equal(r.stops(),1);
 one.drop();peer.drop();stranger.drop();
});

test('missing initial streams do not advance countdown; overdue readiness aborts without rating',async t=>{
 const r=rig(t,{options:{connectGraceMs:600}}),p=r.pair(),{runtime}=r;
 await r.start(p);
 subscribe(r,11);
 for(let i=0;i<14;i++)r.tick();
 assert.equal(runtime.view(11).snapshot.countdownTicksLeft,75);
 const late=subscribe(r,12);
 r.tick(41); // Timestamp is after the deadline, but stream's first link was before it.
 assert.equal(runtime.view(11).snapshot.countdownTicksLeft,74);
 late.drop();
 r.tick();r.tick();await flush(); // Count-in connection lost, so no rating.
 assert.deepEqual(runtime.view(11).result,{outcome:'aborted',cause:'technical_abort',delta:null,ratingAfter:null});
 assert.equal(runtime.view(12).state,'confirmed');

 const q=r.pair(21,22);
 await r.start(q);
 subscribe(r,21);
 r.tick(601);
 assert.equal(runtime.view(21).state,'settling');
 r.tick();await flush();
 assert.equal(runtime.view(21).result.outcome,'aborted');
 assert.equal(q.queue.read(22).state,'idle');
 assert.equal(r.ledger.writes.every(x=>x.result.kind==='aborted'),true);
});

test('last authorized stream loss preserves match/seat and rejects steering until reconnected',async t=>{
 const r=rig(t),p=r.pair(),{runtime}=r;
 subscribe(r,11);
 const peer=subscribe(r,12);
 await r.start(p);advanceToActive(r);
 const seat=runtime.view(12).seatId;
 peer.drop();
 assert.equal(runtime.input(12,p.matchId,{seq:1,angle:0}),'disabled');
 r.tick();
 assert.equal(runtime.view(12).state,'running');
 assert.equal(p.queue.read(12).state,'handoff');
 const back=subscribe(r,12);
 assert.equal(back.track.at(-1).seatId,seat);
 assert.equal(runtime.input(12,p.matchId,{seq:1,angle:0}),'disabled');
 r.tick();
 assert.equal(runtime.input(12,p.matchId,{seq:1,angle:0}),'ok');
 r.tick();
 assert.equal(runtime.view(12).snapshot.players.find(p=>p.id===seat).ack,1);
});

test('uncertain settlement never publishes a result until the exact persisted receipt is read',async t=>{
 let permitted=false;
 const ledger=memoryLedger({settleReply(value,_count,commit){commit();return {...value,receiptDigest:'wrong'};},
  readReply(value){return permitted?value:{...value,receiptDigest:'still wrong'};}});
 const r=rig(t,{ledger}),p=r.pair(),{runtime}=r;
 const one=subscribe(r,11);subscribe(r,12);
 await r.start(p);advanceToActive(r);
 assert.equal(runtime.leave(11,p.matchId),'ok');
 r.tick();r.tick();await flush();
 assert.equal(ledger.count.settle,1);
 assert.equal(runtime.view(11).state,'settling');
 assert.equal(p.queue.read(11).state,'handoff');
 r.tick(250);await flush();
 assert.equal(ledger.count.read,1);
 assert.equal(runtime.view(11).result,undefined);
 assert.equal(one.track.some(x=>x.result),false);
 permitted=true;
 r.tick(500);await flush();
 assert.equal(runtime.view(11).result.outcome,'loss');
 assert.equal(runtime.view(12).result.outcome,'win');
 assert.equal(p.queue.read(11).state,'idle');
 assert.equal(ledger.count.settle,1);
});

test('uncertain start reserves bounded active capacity; only exact read can open it, results expire',async t=>{
 let returnExact=false;
 const ledger=memoryLedger({startReply(){throw Error('response lost');},
   readReply(row){return returnExact?row:null;}});
 const r=rig(t,{ledger,options:{maxMatches:1,resultTtlMs:200,maxSubscribers:3,maxPerAccount:2}}),p=r.pair(),{runtime}=r;
 const primary=subscribe(r,11),spare=subscribe(r,11);
 assert.equal(runtime.subscribe(11,()=>{}),null);
 const peer=subscribe(r,12);
 assert.equal(runtime.subscribe(999,()=>{}),null);
 assert.equal((await r.start(p)).state,'blocked');
 const denied=r.pair(31,32);
 assert.equal((await r.start(denied)).state,'blocked');
 assert.equal(denied.queue.read(31).state,'idle'); // This handoff never called the ledger.
 assert.equal(p.queue.read(11).state,'handoff');
 assert.equal(ledger.count.start,1);
 r.tick(250);await flush();
 assert.equal(runtime.view(11).state,'blocked');
 assert.equal(primary.track.some(x=>x.snapshot),false);
 returnExact=true;
 r.tick(500);await flush();
 assert.equal(runtime.view(11).state,'running');
 assert.equal(ledger.count.start,1);
 advanceToActive(r);
 assert.equal(runtime.leave(12,p.matchId),'ok');
 r.tick();r.tick();await flush();
 assert.equal(runtime.view(11).state,'confirmed');
 r.tick(199);
 assert.equal(runtime.view(11).state,'confirmed');
 r.tick(1);
 assert.deepEqual(runtime.view(11),{state:'idle'});
 assert.deepEqual(peer.track.at(-1),{state:'idle'});
 primary.drop();spare.drop();peer.drop();
 assert.equal(typeof runtime.subscribe(999,()=>{}),'function');
});

test('only an exact still-started read permits one identical settlement retry; unresolved seats remain assigned',async t=>{
 const ledger=memoryLedger({settleReply(){throw Error('delivery unavailable');}});
 const r=rig(t,{ledger,options:{maxMatches:1}}),p=r.pair(),{runtime}=r;
 subscribe(r,11);subscribe(r,12);
 await r.start(p);advanceToActive(r);
 runtime.leave(11,p.matchId);
 r.tick();r.tick();await flush();
 assert.equal(ledger.count.settle,1);
 assert.equal(ledger.count.read,0);
 assert.equal(runtime.view(12).state,'settling');
 r.tick(250);await flush();
 assert.equal(ledger.count.read,1);
 assert.equal(ledger.count.settle,1);
 r.tick();await flush();
 assert.equal(ledger.count.settle,2);
 assert.deepEqual(ledger.writes[0],ledger.writes[1]);
 r.tick(500);await flush();
 assert.equal(ledger.count.read,2);
 assert.equal(runtime.view(11).state,'blocked');
 assert.equal(runtime.view(11).result,undefined);
 assert.equal(p.queue.read(11).state,'handoff');
 for(let i=0;i<5;i++)r.tick(1000);
 assert.equal(ledger.count.settle,2);
 assert.equal(ledger.count.read,2);
 assert.equal(runtime.input(11,p.matchId,{seq:1,angle:0}),'disabled');
});
