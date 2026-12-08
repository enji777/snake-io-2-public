import test from 'node:test';
import assert from 'node:assert/strict';
import {CLAN_TEAM_PLAY_TICK_MS,makeClanTeamPlayRuntime} from '../clan-team-play-runtime.mjs';
import {CLAN_TEAM_RULES} from '../clan-team-simulation.mjs';

const challengeId='00000000-0000-4000-8000-000000000001';
const differentId='00000000-0000-4000-8000-000000000002';
const roster={challengeId,expiresAt:1_500_000,teams:[
 {clanId:'PrivateAmber',players:[{accountId:1,nick:'One'},{accountId:2,nick:'Two'}]},
 {clanId:'PrivateMint',players:[{accountId:3,nick:'Three'},{accountId:4,nick:'Four'}]},
]};
const ids=[1,2,3,4],seed=4;
const deferred=()=>{let resolve;const promise=new Promise(ok=>{resolve=ok;});return {promise,resolve};};
const options={maxSubscribers:12,maxPerAccount:3,resultTtlMs:80};
function lab(t,{reading,extra}={}){
 let at=0,wall=1_000_000,pulse,stopped=0,source=roster;
 const reads=[],errors=[];
 const game=makeClanTeamPlayRuntime({
  now:()=>at,wallNow:()=>wall,makeSeed:()=>seed,onError:e=>errors.push(e.message),
  readRoster:id=>{
   reads.push(id);
   return reading?reading(id,source):ids.includes(id)?source:null;
  },
  schedule(fn,ms){assert.equal(ms,CLAN_TEAM_PLAY_TICK_MS);pulse=fn;return 7;},
  cancel(handle){assert.equal(handle,7);stopped++;},
  ...options,...extra,
 });
 t.after(()=>game.close());
 return {game,reads,errors,setSource:value=>{source=value;},step(count=1){
  for(let i=0;i<count;i++){at+=CLAN_TEAM_PLAY_TICK_MS;wall+=CLAN_TEAM_PLAY_TICK_MS;pulse();}
 },jump(ms){at+=ms;wall+=ms;pulse();},setWall:n=>{wall=n;pulse();},
 stopped:()=>stopped};
}
const inspect=async(g,id,state)=>{const entry=await g.view(id);assert.equal(entry.state,state);return entry;};
const command=(seq,angle=0)=>({seq,angle});

test('each of four eligible accounts must explicitly ready; account input and final stay scoped',async t=>{
 const env=lab(t),g=env.game;
 assert.deepEqual(await g.view(9),{state:'no_match'});
 const initial=await inspect(g,1,'ready_check');
 assert.deepEqual(initial,{state:'ready_check',challengeId,team:'amber',readyCount:0,readyTotal:4,myReady:false,checking:false});
 assert.deepEqual(await g.ready(9,challengeId),{state:'no_match'});
 assert.deepEqual(await g.ready(1,differentId),{state:'no_match'});
 let live1,live3,live9,ticksSeen=0;
 const drop1=g.subscribe(1,frame=>{live1=frame;if(frame.state==='running')ticksSeen++;});
 g.subscribe(3,frame=>{live3=frame;});
 g.subscribe(9,frame=>{live9=frame;});
 assert.equal(typeof drop1,'function');
 const first=g.ready(1,challengeId);
 assert.strictEqual(g.ready(1,challengeId),first);
 assert.equal((await first).readyCount,1);
 assert.equal((await g.ready(2,challengeId)).readyCount,2);
 assert.equal((await g.ready(3,challengeId)).readyCount,3);
 assert.equal((await inspect(g,4,'ready_check')).myReady,false);
 env.step(75); // Queued willingness is not a match and cannot tick.
 assert.equal((await inspect(g,1,'ready_check')).readyCount,3);
 const readBefore=env.reads.length;
 const fourth=await g.ready(4,challengeId);
 assert.equal(fourth.state,'running');
 assert.deepEqual(env.reads.slice(readBefore),[4,1,2,3,4]); // Fourth plus all revalidated.
 const {matchId}=fourth;
 assert.match(matchId,/^clan_[a-f0-9]{64}$/);
 assert.equal((await g.ready(4,challengeId)).matchId,matchId);
 assert.equal((await g.cancel(1,challengeId)).state,'running');
 assert.equal(live1.team,'amber');assert.equal(live3.team,'mint');
 assert.equal(live9.state,'no_match');assert.equal(live1.snapshot.phase,'countdown');
 assert.notEqual(live1.seatId,live3.seatId);
 assert.strictEqual(live1.snapshot,live3.snapshot);
 assert(!JSON.stringify(live1).includes('PrivateAmber'));
 assert(live1.snapshot.players.every(p=>!Object.hasOwn(p,'accountId')&&!Object.hasOwn(p,'token')));
 assert.equal(g.input(9,matchId,command(1)),'match_mismatch');
 assert.equal(g.input(1,matchId,command(1)),'disabled');
 env.step(CLAN_TEAM_RULES.countdownTicks);
 assert.equal(live1.snapshot.phase,'active');
 assert.equal(g.input(1,matchId,{seq:1,angle:0,seatId:live3.seatId}),'invalid');
 assert.equal(g.input(1,matchId,command(1,Math.PI/2)),'ok');
 assert.equal(g.input(1,matchId,command(1,0)),'stale');
 assert.equal(g.input(2,matchId,command(1)),'disabled'); // No authenticated live attachment.
 env.step();
 const own=live1.snapshot.players.find(p=>p.id===live1.seatId);
 assert.equal(own.ack,1);assert.equal(own.turn,Math.PI/2);
 assert.strictEqual(live1.snapshot,live3.snapshot);
 const saved=live1;
 drop1();
 assert.equal(g.input(1,matchId,command(2)),'disabled');
 env.step();
 assert.strictEqual(live1,saved);
 assert.equal(live3.snapshot.activeTicks,2); // Disconnect is not a simulation event.
 g.subscribe(1,frame=>{live1=frame;});
 assert.equal(live1.snapshot.activeTicks,2);
 env.step(CLAN_TEAM_RULES.activeTicks-2);
 const a=await inspect(g,1,'finished'),b=await inspect(g,3,'finished');
 assert.equal(a.matchId,matchId);assert.equal(b.matchId,matchId);
 assert.strictEqual(a.result.teams,b.result.teams);
 assert.equal(a.result.winner,b.result.winner);
 assert.equal(a.result.cause,'time');
 if(a.result.winner===null)assert.deepEqual([a.result.outcome,b.result.outcome],['draw','draw']);
 else assert.deepEqual([a.result.outcome,b.result.outcome],a.result.winner==='amber'?['win','loss']:['loss','win']);
 assert.equal(g.input(1,matchId,command(2)),'match_mismatch');
 assert(ticksSeen>=75);assert(!Object.hasOwn(a.result,'coins'));
 env.step(2);
 assert.deepEqual(await g.view(1),{state:'no_match'});
 assert.deepEqual(await g.ready(1,challengeId),{state:'no_match'}); // No repeat after result TTL.
 assert.deepEqual(env.errors,[]);
});

test('cancel of own readiness while all four are revalidated prevents launch; subsequent explicit ready can start',async t=>{
 const waiting=deferred(),entered=deferred();
 let hold=false;
 const env=lab(t,{reading(id,source){
  if(hold&&id===1){entered.resolve();return waiting.promise;}
  return ids.includes(id)?source:null;
 }}),g=env.game;
 for(const id of [1,2,3])await g.ready(id,challengeId);
 hold=true;
 const fourth=g.ready(4,challengeId);
 await entered.promise;
 const checking=await inspect(g,2,'ready_check');
 assert.equal(checking.checking,true);assert.equal(checking.readyCount,4);
 const canceled=await g.cancel(1,challengeId);
 assert.equal(canceled.myReady,false);assert.equal(canceled.readyCount,3);assert.equal(canceled.checking,false);
 waiting.resolve(roster);hold=false;
 assert.equal((await fourth).state,'ready_check');
 assert.equal((await inspect(g,2,'ready_check')).myReady,true);
 assert.equal((await g.ready(1,challengeId)).state,'running');
 assert.deepEqual(env.errors,[]);
});

test('cancel while first readiness lookup is waiting invalidates only that in-flight choice',async t=>{
 const waiting=deferred(),entered=deferred();
 let hold=true;
 const env=lab(t,{reading(id,source){
  if(hold&&id===1){entered.resolve();return waiting.promise;}
  return ids.includes(id)?source:null;
 }}),g=env.game;
 const first=g.ready(1,challengeId);
 await entered.promise;
 assert.deepEqual(await g.cancel(1,challengeId),{state:'no_match'});
 hold=false;waiting.resolve(roster);
 assert.deepEqual(await first,{state:'no_match'});
 assert.equal((await inspect(g,1,'ready_check')).myReady,false);
 assert.equal((await g.ready(2,challengeId)).readyCount,1);
 assert.equal((await inspect(g,1,'ready_check')).myReady,false);
});

test('full roster divergence or vanished challenge during final re-read cannot launch',async t=>{
 for(const change of ['name','removed','expired','same-sided']){
  const env=lab(t,{reading(id,source){
   if(verifying&&id===2){
    if(change==='removed')return null;
    const modified=structuredClone(source);
    if(change==='name')modified.teams[0].players[1].nick='Replaced';
    if(change==='expired')modified.expiresAt=999_999;
    if(change==='same-sided')modified.teams.reverse();
    return modified;
   }
   return ids.includes(id)?source:null;
  }}),g=env.game;
  let verifying=false;
  for(const id of [1,2,3])assert.equal((await g.ready(id,challengeId)).state,'ready_check');
  verifying=true;
  assert.deepEqual(await g.ready(4,challengeId),{state:'no_match'});
  env.step(75);
  const old=await inspect(g,1,'ready_check');
  assert.equal(old.readyCount,0);
  assert.equal(old.myReady,false);
  assert.deepEqual(env.errors,[]);
 }
});

test('source expiry drops waiting state, subscriptions are bounded, and close is idempotent',async t=>{
 const env=lab(t,{extra:{maxSubscribers:2,maxPerAccount:1,readyTtlMs:80}}),g=env.game;
 let latest;
 const release=g.subscribe(1,value=>{latest=value;});
 assert.equal(g.subscribe(1,()=>{}),null);
 assert.equal(typeof g.subscribe(2,()=>{}),'function');
 assert.equal(g.subscribe(3,()=>{}),null);
 assert.equal((await g.ready(1,challengeId)).myReady,true);
 assert.equal(latest.state,'ready_check');
 env.step(2); // Ready check lifetime, not a game.
 assert.equal(latest.state,'no_match');
 assert.equal((await inspect(g,1,'ready_check')).myReady,false);
 await g.ready(1,challengeId);
 env.setWall(roster.expiresAt);
 assert.equal(latest.state,'no_match');
 assert.deepEqual(await g.view(1),{state:'no_match'});
 release();assert.equal(typeof g.subscribe(3,()=>{}),'function');
 g.close();g.close();
 assert.equal(env.stopped(),1);
 assert.equal(g.subscribe(4,()=>{}),null);
 assert.deepEqual(await g.ready(1,challengeId),{state:'no_match'});
});

test('pending status verifies authority, discarding exact consent only on a confirmed change',async t=>{
 let lookup='current';
 const env=lab(t,{reading(id,source){
  if(id===1&&lookup==='transient')throw Error('fixture temporary');
  if(lookup==='canceled')return null;
  if(id===2&&lookup==='diverged'){
   const changed=structuredClone(source);changed.teams[0].players[1].nick='New incarnation';
   return changed;
  }
  return ids.includes(id)?source:null;
 }}),g=env.game;
 await g.ready(1,challengeId);await g.ready(2,challengeId);
 lookup='transient';
 assert.deepEqual(await g.view(1),{state:'no_match'});
 assert.equal((await inspect(g,2,'ready_check')).readyCount,2);
 lookup='diverged';
 assert.deepEqual(await g.view(2),{state:'no_match'});
 assert.equal((await inspect(g,1,'ready_check')).readyCount,0);
 lookup='current';
 await g.ready(1,challengeId);await g.ready(2,challengeId);
 lookup='canceled';
 assert.deepEqual(await g.view(2),{state:'no_match'});
 assert.deepEqual(await g.view(3),{state:'no_match'});
 assert.deepEqual(env.errors,['clan_team_roster_failed']);
});

test('a late pending status read cannot regress an already launched match',async t=>{
 const wait=deferred(),entered=deferred();
 let delayed=false;
 const env=lab(t,{reading(id,source){
  if(id===1&&delayed){delayed=false;entered.resolve();return wait.promise;}
  return ids.includes(id)?source:null;
 }}),g=env.game;
 for(const id of [1,2,3])await g.ready(id,challengeId);
 delayed=true;
 const slow=g.view(1);
 await entered.promise;
 const running=await g.ready(4,challengeId);
 assert.equal(running.state,'running');
 wait.resolve(null);
 const own=await slow;
 assert.equal(own.state,'running');assert.equal(own.matchId,running.matchId);
 assert.equal((await inspect(g,2,'running')).matchId,running.matchId);
});

function durableFixture({onStart,onFinish,onAbort}={}){
 const calls={start:[],finish:[],abort:[],read:[]};
 let saved=null;
 const team=id=>id<=2?'amber':'mint';
 const store={
  async start(body){
   calls.start.push(body);
   if(saved?.challengeId===body.challengeId)return null;
   const {challengeId,matchId}=body;
   saved={state:'running',challengeId,matchId,...(Object.hasOwn(body,'cupGame')?{cupGame:body.cupGame}:{})};
   return onStart?onStart(saved):saved;
  },
  async finish(body){
   calls.finish.push(body);
   assert.equal(saved?.matchId,body.matchId);
   saved={...saved,state:'finished',result:body.result,playedAt:1_200_000};
   return onFinish?onFinish(saved):saved;
  },
  async abort(body){
   calls.abort.push(body);
   assert.equal(saved?.matchId,body.matchId);
   saved={...saved,state:'aborted',playedAt:1_200_000};
   return onAbort?onAbort(saved):saved;
  },
  recoverAbandoned(){
   if(saved?.state!=='running')return 0;
   saved={...saved,state:'aborted',playedAt:1_200_000};
   return 1;
  },
  readOwn(id){
   calls.read.push(id);
   if(!ids.includes(id)||!saved)return null;
   const t=team(id);
   return {...saved,team:t,...(saved.result?{result:{...saved.result,outcome:
     saved.result.winner===null?'draw':saved.result.winner===t?'win':'loss'}}:{})};
  },
 };
 return {store,calls,record:()=>saved,setRecord:value=>{saved=value;}};
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));

test('durable start precedes all running states; final waits for exact ack and survives a new runtime',async t=>{
 const startGate=deferred(),startEntered=deferred(),finishGate=deferred(),finishEntered=deferred();
 const source=durableFixture({onStart(record){startEntered.resolve(record);return startGate.promise;},
   onFinish(record){finishEntered.resolve(record);return finishGate.promise;}});
 const env=lab(t,{extra:{matchStore:source.store}}),g=env.game;
 let stream;
 g.subscribe(1,state=>{stream=state;});
 for(const id of [1,2,3])await g.ready(id,challengeId);
 assert.equal(source.calls.start.length,0);
 const fourth=g.ready(4,challengeId);
 const startingRecord=await startEntered.promise;
 const waiting=await inspect(g,3,'settling');
 assert.equal(waiting.stage,'start');assert.equal(waiting.team,'mint');
 assert.equal(waiting.matchId,startingRecord.matchId);
 assert(!Object.hasOwn(waiting,'snapshot'));assert(!Object.hasOwn(waiting,'seatId'));
 assert.equal(g.input(1,waiting.matchId,command(1)),'disabled');
 env.step(75);
 assert.equal((await g.cancel(1,challengeId)).stage,'start');
 assert.equal((await g.ready(2,challengeId)).stage,'start');
 assert.equal(source.calls.start.length,1);
 assert.deepEqual(source.calls.start[0].teams.map(gr=>[gr.clanId,gr.players.map(p=>p.accountId)]),
  [['PrivateAmber',[1,2]],['PrivateMint',[3,4]]]);
 startGate.resolve(startingRecord);
 assert.equal((await fourth).state,'running');
 assert.equal(stream.snapshot.phase,'countdown');
 assert.equal(stream.snapshot.countdownTicksLeft,75);
 env.step(75+3000);
 const finishedRecord=await finishEntered.promise;
 const saving=await inspect(g,1,'settling');
 assert.equal(saving.stage,'finish');
 assert(!Object.hasOwn(saving,'result'));
 assert.equal(g.input(1,saving.matchId,command(1)),'disabled');
 assert.equal(source.calls.finish.length,1);
 finishGate.resolve(finishedRecord);
 await flush();
 const final=await inspect(g,1,'finished');
 assert.equal(final.result.outcome,'win');
 assert.equal(final.result.winner,'amber');
 assert.equal(final.playedAt,1_200_000);
 assert.equal(final.matchId,waiting.matchId);
 assert.equal(source.calls.abort.length,0);
 g.close();
 const restored=lab(t,{extra:{matchStore:source.store}}).game;
 const other=await inspect(restored,3,'finished');
 assert.equal(other.matchId,final.matchId);
 assert.equal(other.result.outcome,'loss');
 assert.equal(other.playedAt,final.playedAt);
 assert(!Object.hasOwn(other,'seatId'));assert(!Object.hasOwn(other,'snapshot'));
 assert.deepEqual(await restored.view(9),{state:'no_match'});
 assert.equal((await restored.ready(4,challengeId)).state,'finished');
 assert.deepEqual([source.calls.start.length,source.calls.finish.length,source.calls.abort.length],[1,1,0]);
});

test('unknown start or recovered abandoned match never launches again',async t=>{
 const source=durableFixture({onStart(){throw Error('fixture lost start reply');}});
 const env=lab(t,{extra:{matchStore:source.store}}),g=env.game;
 for(const id of [1,2,3])await g.ready(id,challengeId);
 const failed=await g.ready(4,challengeId);
 assert.equal(failed.state,'blocked');assert.equal(failed.stage,'start');
 assert.equal((await g.ready(1,challengeId)).state,'blocked');
 const {...gone}=await g.view(2);
 assert.equal(gone.state,'blocked');assert(!Object.hasOwn(gone,'seatId'));
 env.jump(300_000);
 assert.equal((await g.ready(1,challengeId)).state,'blocked');
 assert.equal(source.calls.start.length,1);
 assert.equal(source.calls.finish.length,0);
 g.close();
 assert.equal(source.store.recoverAbandoned(),1);
 const restored=lab(t,{extra:{matchStore:source.store}}).game;
 const aborted=await inspect(restored,1,'aborted');
 assert.equal(aborted.matchId,failed.matchId);assert(!Object.hasOwn(aborted,'result'));
 assert.equal((await restored.ready(2,challengeId)).state,'aborted');
 assert.equal(source.calls.start.length,1);
});

test('unknown terminal acknowledgement stays blocked until a matching read-back and is never written twice',async t=>{
 const source=durableFixture({onFinish(){throw Error('fixture lost final acknowledgement');}});
 const env=lab(t,{extra:{matchStore:source.store}}),g=env.game;
 let latest;
 g.subscribe(1,state=>{latest=state;});
 for(const id of ids)await g.ready(id,challengeId);
 env.step(75+3000);
 await flush();
 assert.equal(latest.state,'blocked');assert.equal(latest.stage,'finish');
 assert(!Object.hasOwn(latest,'result'));
 const exact=source.record();
 const bad=structuredClone(exact);
 bad.result.teams[0].score+=1; // Well-shaped but not the match's final.
 source.setRecord(bad);
 assert.equal((await inspect(g,1,'blocked')).stage,'finish');
 assert.equal(latest.state,'blocked');
 source.setRecord(exact);
 const own=await inspect(g,1,'finished'),peer=await inspect(g,3,'finished');
 assert.deepEqual(own.result.teams,exact.result.teams);
 assert.equal(peer.result.outcome,'loss');
 assert.equal(source.calls.finish.length,1);
 assert.equal(source.calls.abort.length,0);
});

test('watchdog issues one durable technical abort rather than publishing a winner',async t=>{
 const source=durableFixture();
 const env=lab(t,{extra:{matchStore:source.store}}),g=env.game;
 let latest;
 g.subscribe(1,state=>{latest=state;});
 for(const id of ids)await g.ready(id,challengeId);
 const id=latest.matchId;
 env.jump(240_001);
 assert.equal(latest.state,'settling');assert.equal(latest.stage,'abort');assert(!Object.hasOwn(latest,'result'));
 await flush();
 const aborted=await inspect(g,1,'aborted');assert.equal(aborted.matchId,id);
 assert(!Object.hasOwn(aborted,'result'));
 env.step(1000);
 assert.equal(source.calls.abort.length,1);assert.equal(source.calls.finish.length,0);
});

test('cup promotion does not inherit three friendly readies; all four fresh scoped readies reserve only the cup slot',async t=>{
 const source=durableFixture();
 const env=lab(t,{extra:{matchStore:source.store}}),g=env.game;
 const snapshots=new Map();
 for(const id of ids)g.subscribe(id,state=>snapshots.set(id,state));
 for(const id of [1,2,3])assert.equal((await g.ready(id,challengeId)).readyCount,id);
 assert.equal(source.calls.start.length,0);
 env.setSource({...roster,cupGame:2});
 assert.deepEqual(await g.ready(4,challengeId),{state:'no_match'});
 const promoted=await inspect(g,3,'ready_check');
 assert.deepEqual([promoted.cupGame,promoted.readyCount,promoted.myReady],[2,0,false]);
 assert.throws(()=>g.ready(4,challengeId,0),/invalid_clan_team_ready/);
 assert.deepEqual(await g.ready(4,challengeId,1),{state:'no_match'});
 assert.equal((await g.ready(1,challengeId,2)).readyCount,1);
 assert.deepEqual(await g.cancel(1,challengeId),{state:'no_match'});
 assert.deepEqual(await g.cancel(1,challengeId,3),{state:'no_match'});
 assert.equal((await inspect(g,1,'ready_check')).myReady,true);
 assert.equal((await g.ready(2,challengeId,2)).readyCount,2);
 assert.equal((await g.cancel(1,challengeId,2)).readyCount,1);
 assert.equal((await g.ready(3,challengeId,2)).readyCount,2);
 assert.equal((await g.ready(4,challengeId,2)).readyCount,3);
 assert.equal(source.calls.start.length,0);
 const live=await g.ready(1,challengeId,2);
 assert.equal(live.state,'running');assert.equal(live.cupGame,2);
 assert.equal(source.calls.start.length,1);
 assert.deepEqual(source.calls.start[0],{challengeId,matchId:live.matchId,teams:roster.teams,cupGame:2});
 for(const id of ids){
  const dto=snapshots.get(id);
  assert.equal(dto.matchId,live.matchId);assert.equal(dto.cupGame,2);
 }
 assert.deepEqual(await g.ready(1,challengeId),{state:'no_match'});
 assert.deepEqual(await g.cancel(1,challengeId),{state:'no_match'});
 assert.equal((await g.ready(1,challengeId,2)).matchId,live.matchId);
 assert.equal(source.calls.start.length,1);
 env.step(75+3000);await flush();
 const final=await inspect(g,1,'finished');
 assert.equal(final.cupGame,2);assert.equal(final.matchId,live.matchId);
 assert.equal(source.calls.finish.length,1);
 g.close();
 const recovered=lab(t,{extra:{matchStore:source.store}}).game;
 const historical=await inspect(recovered,4,'finished');
 assert.equal(historical.cupGame,2);assert.equal(historical.matchId,live.matchId);
 assert(!Object.hasOwn(historical,'seatId'));
 assert.deepEqual(await recovered.ready(1,challengeId),{state:'no_match'});
 assert.equal((await recovered.ready(1,challengeId,2)).matchId,live.matchId);
 assert.equal(source.calls.start.length,1);
});

test('stale fourth friendly authority read cannot evict an already fresh cup ready set',async t=>{
 const source=durableFixture(),old=deferred(),entered=deferred();
 let delayFourth=false;
 const env=lab(t,{extra:{matchStore:source.store},reading(id,value){
  if(id===4&&delayFourth){delayFourth=false;entered.resolve();return old.promise;}
  return ids.includes(id)?value:null;
 }}),g=env.game;
 for(const id of [1,2,3])await g.ready(id,challengeId);
 delayFourth=true;
 const stale=g.ready(4,challengeId);
 await entered.promise;
 env.setSource({...roster,cupGame:1});
 assert.deepEqual((await inspect(g,1,'ready_check')).readyCount,0);
 assert.equal((await g.ready(1,challengeId,1)).readyCount,1);
 assert.equal((await g.ready(2,challengeId,1)).readyCount,2);
 old.resolve(roster);
 assert.deepEqual(await stale,{state:'no_match'});
 const pending=await inspect(g,2,'ready_check');
 assert.deepEqual([pending.cupGame,pending.readyCount,pending.myReady],[1,2,true]);
 assert.equal(source.calls.start.length,0);
 assert.equal((await g.ready(3,challengeId,1)).readyCount,3);
 assert.equal((await g.ready(4,challengeId,1)).state,'running');
 assert.equal(source.calls.start.length,1);
 assert.equal(source.calls.start[0].cupGame,1);
});

test('cup mode requires durable start authority and a valid integer slot',async t=>{
 const env=lab(t),g=env.game;
 for(const cupGame of [null,'1',0,4]){
  env.setSource({...roster,cupGame});
  assert.deepEqual(await g.view(1),{state:'no_match'});
  assert.deepEqual(await g.ready(1,challengeId),{state:'no_match'});
 }
 env.setSource({...roster,cupGame:1});
 assert.deepEqual(await g.view(1),{state:'no_match'});
 for(const id of ids)assert.deepEqual(await g.ready(id,challengeId,1),{state:'no_match'});
});

test('definitive friendly rollback loses promotion race, releasing only for independently verified exact cup scope',async t=>{
 const durable=durableFixture(),attempts=[];
 let env;
 const store={...durable.store};
 store.start=body=>{
  attempts.push(body);
  if(body.cupGame===undefined){
   env.setSource({...roster,cupGame:3});
   return null; // SQLite rolled back the stale friendly start.
  }
  return durable.store.start(body);
 };
 env=lab(t,{extra:{matchStore:store}});
 const g=env.game,states=[];
 g.subscribe(1,state=>states.push(state));
 for(const id of [1,2,3])await g.ready(id,challengeId);
 assert.deepEqual(await g.ready(4,challengeId),{state:'no_match'});
 assert.equal(attempts.length,1);assert(!Object.hasOwn(attempts[0],'cupGame'));
 assert.equal(states.some(v=>v.state==='running'),false);
 const initial=await inspect(g,1,'ready_check');
 assert.deepEqual([initial.cupGame,initial.readyCount],[3,0]);
 for(const id of [1,2,3])assert.equal((await g.ready(id,challengeId,3)).readyCount,id);
 assert.equal((await g.ready(4,challengeId,3)).state,'running');
 assert.equal(attempts.length,2);assert.equal(durable.calls.start.length,1);
});

test('start with unknown acknowledgments or changed identity cannot release a stale friendly reservation for cup',async t=>{
 for(const caseName of ['unknown','changed','one-sided']){
  const durable=durableFixture();
  let env,attempts=0;
  const store={...durable.store,start(){
   attempts++;
   const promoted=structuredClone(roster);promoted.cupGame=1;
   if(caseName==='changed')promoted.teams[0].players[0].nick='New captain nickname';
   env.setSource(promoted);
   if(caseName==='unknown')throw Error('fixture unknown write result');
   return null;
  }};
  env=lab(t,{extra:{matchStore:store},reading(id,value){
   if(caseName==='one-sided'&&value.cupGame&&id===2)return roster;
   return ids.includes(id)?value:null;
  }});
  for(const id of [1,2,3])await env.game.ready(id,challengeId);
  const failed=await env.game.ready(4,challengeId);
  assert.equal(failed.state,'blocked');assert.equal(failed.stage,'start');
  for(const id of ids)assert.deepEqual(await env.game.ready(id,challengeId,1),{state:'no_match'});
  assert.equal(attempts,1);
 }
});
