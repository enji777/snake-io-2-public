import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join as pathJoin} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';
import {makeServer} from '../server.mjs';
import {makeUnifiedServer} from '../../server.mjs';

const defer=()=>Promise.withResolvers();
const noPending={active:0,preparing:0,settling:0,unconfirmedStarts:0};
async function setup(t,{instance,...options}={}){
 const server=instance??makeServer({roundOptions:{seconds:.65,countdown:.15},...options});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>server.stop());
 const base='http://127.0.0.1:'+server.address().port;
 const post=(path,data={},token,extra={})=>fetch(base+path,{
  method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...extra},
  body:JSON.stringify(data),signal:AbortSignal.timeout(6000)
 });
 const op=(p,name,data,extra)=>post('/room/'+p.room+'/'+name,data,p.token,extra);
 const join=async data=>{
  const response=await post('/room',data);
  assert.equal(response.status,201);
  return {...await response.json(),resume:response.headers.get('set-cookie').split(';',1)[0]};
 };
 async function watch(p){
  const ctrl=new AbortController();
  const response=await fetch(base+'/room/'+p.room+'/stream',{
   headers:{Authorization:'Bearer '+p.token},signal:AbortSignal.any([ctrl.signal,AbortSignal.timeout(6000)])
  });
  assert.equal(response.status,200);
  const reader=response.body.getReader(),text=new TextDecoder();
  let q='';
  const close=()=>ctrl.abort();
  t.after(close);
  return {close,async phase(want,accept=()=>true){
   for(;;){
    const i=q.indexOf('\n\n');
    if(i<0){const {value,done}=await reader.read();assert.equal(done,false);q+=text.decode(value,{stream:true});continue;}
    const event=q.slice(0,i);q=q.slice(i+2);
    if(event.startsWith('event: heartbeat')){
     assert.equal((await op(p,'heartbeat',JSON.parse(event.split('\ndata: ')[1]))).status,200);continue;
    }
    if(!event.startsWith('event: snapshot'))continue;
    const packet=JSON.parse(event.split('\ndata: ')[1]);
    if(packet.round?.phase===want&&accept(packet))return packet;
   }
  }};
 }
 const resume=async p=>{
  const r=await post('/room/'+p.room+'/resume',{id:p.id},null,{Origin:base,Cookie:p.resume});
  assert.equal(r.status,200);return {...await r.json(),resume:p.resume};
 };
 return {server,base,post,op,join,watch,resume};
}
async function rejected(response,error='server_draining'){
 const r=await response;assert.equal(r.status,503);assert.deepEqual(await r.json(),{error});
}

test('loopback drain freezes new work but delivers the same durable final to both timed clients',async t=>{
 const finalGate=defer(),receiptEntered=defer(),receipts=[];
 const h=await setup(t,{matchAccounts:{
  identity:req=>({rewardSeat:()=>Number(req.headers['x-test-account'])||null}),
  start:()=>{},abortStart:()=>assert.fail('an admitted round cannot be cancelled by drain'),
  record:(match,context)=>{
   receipts.push({match,context});receiptEntered.resolve();return finalGate.promise;
  }
 }});
 // Both quick seats exist, only one has a stream before the fence.
 const q1=await h.join({mode:'quick'}),sq1=await h.watch(q1),q2=await h.join({mode:'quick'});
 await sq1.phase('waiting');assert.equal(q1.room,q2.room);
 // Prepare a normal paid match, using explicit synthetic account metadata.
 const joinAccount=async (data,id)=>{
  const response=await h.post('/room',data,null,{'X-Test-Account':String(id)});
  assert.equal(response.status,201);
  return {...await response.json(),resume:response.headers.get('set-cookie').split(';',1)[0]};
 };
 const a=await joinAccount({mode:'timed',nick:'A'},7),b=await joinAccount({code:a.room,nick:'B'},8);
 const sa=await h.watch(a),sb=await h.watch(b);await Promise.all([sa.phase('waiting'),sb.phase('waiting')]);
 assert.equal((await h.op(a,'start-round')).status,200);
 await sa.phase('countdown');
 let drained=false;
 const underway=h.server.beginDrain({timeoutMs:4000});
 void underway.then(()=>{drained=true;});
 assert.equal(h.server.beginDrain({timeoutMs:1}),underway);
 await rejected(h.post('/room',{mode:'quick'}));
 await rejected(h.post('/room',{code:a.room}));
 await rejected(h.op(a,'start-round'));
 const sq2=await h.watch(q2);assert.equal((await sq2.phase('waiting')).round.number,0);
 await sa.phase('active');
 assert.equal((await h.op(a,'input',{seq:1,angle:0,boost:false})).status,200);
 const newB=await h.resume(b),sb2=await h.watch(newB);
 await receiptEntered.promise;
 await Promise.all([sa.phase('settling'),sb2.phase('settling')]);
 assert.equal(drained,false,'receipt must be durably acknowledged to drain');
 finalGate.resolve();
 const [finalA,finalB,result]=await Promise.all([sa.phase('finished'),sb2.phase('finished'),underway]);
 assert.deepEqual(result,{status:'drained',...noPending});
 assert.deepEqual(finalA.round.ranking,finalB.round.ranking);
 assert.equal(receipts.length,1);assert.equal(receipts[0].context.durable,true);
 assert.deepEqual(new Set(receipts[0].match.awards.map(x=>x.userId)),new Set([7,8]));
 // A tick with both quick streams did not auto-start, and completion keeps the fence.
 assert.equal((await sq2.phase('waiting')).round.number,0);
 await rejected(h.op(a,'start-round'));
});

test('loopback drain catches delayed create, invite join and durable preparation crossing the fence',async t=>{
 const identityGate=defer(),startGate=defer(),abortGate=defer(),identityEntered=defer(),startEntered=defer(),abortEntered=defer();
 let delayedIdentities=0,staged;const aborted=[];
 const h=await setup(t,{maxRooms:2,matchAccounts:{
  async identity(req){
   if(req.headers['x-fixture-wait']){
    if(++delayedIdentities===2)identityEntered.resolve();await identityGate.promise;
   }
   return {rewardSeat:()=>7};
  },
  async start(desc){staged=desc;startEntered.resolve();await startGate.promise;},
  async abortStart(id){aborted.push(id);abortEntered.resolve();await abortGate.promise;},
  record:()=>assert.fail('an unpublished prepared start cannot finalize')
 }});
 const waitingInvite=await h.join({mode:'timed'}),a=await h.join({mode:'timed'}),sa=await h.watch(a);
 const initial=await sa.phase('waiting');
 const heldCreate=h.post('/room',{mode:'timed'},null,{'X-Fixture-Wait':'yes'});
 const heldInvite=h.post('/room',{code:waitingInvite.room},null,{'X-Fixture-Wait':'yes'});
 const starting=h.op(a,'start-round');
 await Promise.all([identityEntered.promise,startEntered.promise]);
 let ended=false;
 const drained=h.server.beginDrain({timeoutMs:4000});
 void drained.then(()=>{ended=true;});
 identityGate.resolve();startGate.resolve();
 await Promise.all([rejected(heldCreate),rejected(heldInvite),abortEntered.promise]);
 assert.equal(ended,false,'unconfirmed abort is not considered terminal');
 assert.deepEqual(aborted,[staged.matchId]);
 const parked=await sa.phase('waiting');
 assert.equal(parked.round.number,0);assert.deepEqual(parked.players,initial.players);
 abortGate.resolve();
 await rejected(starting);
 assert.deepEqual(await drained,{status:'drained',...noPending});
 const lobby=await h.watch(waitingInvite);
 assert.equal((await lobby.phase('waiting')).players.length,1);
});

test('bounded drain reports a disconnected match still settling, never a false final',async t=>{
 const receiptEntered=defer(),recordGate=defer();
 const h=await setup(t,{roundOptions:{seconds:.28,countdown:.08},matchAccounts:{
  identity:()=>({rewardSeat:()=>7}),start:()=>{},abortStart:()=>{},
  record:()=>{receiptEntered.resolve();return recordGate.promise;}
 }});
 const a=await h.join({mode:'timed'}),sa=await h.watch(a);
 assert.equal((await h.op(a,'start-round')).status,200);
 await sa.phase('countdown');sa.close();
 await receiptEntered.promise;
 const since=performance.now();
 const drained=await h.server.beginDrain({timeoutMs:200});
 assert.deepEqual(drained,{status:'deadline',...noPending,settling:1});
 assert.ok(performance.now()-since>=150&&performance.now()-since<1500);
 const reopened=await h.watch(await h.resume(a));
 assert.equal((await reopened.phase('settling')).round.ranking.length,0);
 recordGate.resolve();
 assert.equal((await reopened.phase('finished')).round.ranking.length,1);
 await rejected(h.post('/room',{}));
});

test('a disconnect after admitted start can drain once the untended final is durable',async t=>{
 const receiptEntered=defer(),recordGate=defer();
 const h=await setup(t,{roundOptions:{seconds:.25,countdown:.08},matchAccounts:{
  identity:()=>({rewardSeat:()=>7}),start:()=>{},abortStart:()=>{},
  record:()=>{receiptEntered.resolve();return recordGate.promise;}
 }});
 const a=await h.join({mode:'timed'}),sa=await h.watch(a);
 assert.equal((await h.op(a,'start-round')).status,200);
 await sa.phase('countdown');sa.close();
 const ready=h.server.beginDrain({timeoutMs:1800});
 await receiptEntered.promise;
 recordGate.resolve();
 assert.deepEqual(await ready,{status:'drained',...noPending});
 assert.equal((await (await h.watch(await h.resume(a))).phase('finished')).round.ranking.length,1);
});

for(const [kind,abortStart] of [
 ['failure',async()=>{throw Error('fixture_abort_down');}],
 ['no committed change',async()=>false]
])test('drain reports an unconfirmed abort separately from a clean drain: '+kind,async t=>{
 const entered=defer(),store=defer();
 const h=await setup(t,{matchAccounts:{
  identity:()=>({rewardSeat:()=>7}),
  async start(){entered.resolve();await store.promise;},
  abortStart,
  record:()=>assert.fail('an unpublished prepared start cannot finalize')
 }});
 const a=await h.join({mode:'timed'}),sa=await h.watch(a);await sa.phase('waiting');
 const start=h.op(a,'start-round');
 await entered.promise;
 const ready=h.server.beginDrain({timeoutMs:3000});
 store.resolve();
 await rejected(start,'start_storage_unavailable');
 assert.deepEqual(await ready,{status:'needs_recovery',...noPending,unconfirmedStarts:1});
 assert.equal((await sa.phase('waiting')).round.number,0);
});


test('actual SQLite final and queued reward survive drain then fresh unified runtime, once',async t=>{
 const directory=await mkdtemp(pathJoin(tmpdir(),'snake-drain-sqlite-'));
 const dbPath=pathJoin(directory,'accounts.sqlite'),servers=[];
 function sql(fn){
  const db=new DatabaseSync(dbPath);try{return fn(db);}finally{db.close();}
 }
 const boot=async()=>{
  const instance=makeUnifiedServer({dbPath,roundOptions:{seconds:.32,countdown:.12}});
  servers.push(instance);return setup(t,{instance});
 };
 try{
  const first=await boot();
  const reg=await first.post('/api/account/register',{username:'DrainReal_Player',password:'factory-fixture-snake-29'});
  assert.equal(reg.status,201);
  const cookie=reg.headers.get('set-cookie').split(';',1)[0];
  const join=await first.post('/room',{mode:'timed'},null,{Cookie:cookie});
  assert.equal(join.status,201);const actor=await join.json(),stream=await first.watch(actor);
  sql(db=>db.exec("CREATE TRIGGER blocked_drain_reward BEFORE INSERT ON ledger WHEN NEW.action_key LIKE 'match:%' BEGIN SELECT RAISE(ABORT,'fixture_wallet'); END;"));
  assert.equal((await first.op(actor,'start-round')).status,200);
  await stream.phase('countdown');
  const [outcome,finish]=await Promise.all([first.server.beginDrain({timeoutMs:4000}),stream.phase('finished')]);
  assert.deepEqual(outcome,{status:'drained',...noPending});
  const persisted=sql(db=>db.prepare('SELECT match_id AS id, state, finish_payload AS payload FROM match_lifecycle_v1').get());
  assert.equal(persisted.state,'final');
  assert.equal(sql(db=>db.prepare('SELECT payload FROM match_outbox WHERE id=?').get(persisted.id)).payload,persisted.payload);
  assert.equal(sql(db=>db.prepare('SELECT count(*) n FROM ledger WHERE action_key=?').get('match:'+persisted.id)).n,0);
  await first.server.stop();
  sql(db=>db.exec('DROP TRIGGER blocked_drain_reward'));
  const restarted=await boot();
  let matches;
  for(let i=0;i<60;i++){
   const history=await fetch(restarted.base+'/api/account/matches',{headers:{cookie}});
   assert.equal(history.status,200);({matches}=await history.json());
   if(matches[0]?.payout.state==='applied')break;
   await delay(50);
  }
  assert.equal(matches.length,1);assert.equal(matches[0].state,'final');
  assert.equal(matches[0].id,persisted.id);
  assert.equal(matches[0].score,finish.round.ranking[0].score);
  assert.deepEqual(matches[0].payout,{state:'applied',coins:10});
  assert.equal(sql(db=>db.prepare('SELECT count(*) n FROM ledger WHERE action_key=?').get('match:'+persisted.id)).n,1);
  assert.equal(sql(db=>db.prepare('SELECT count(*) n FROM match_outbox WHERE id=?').get(persisted.id)).n,0);
  const profile=await fetch(restarted.base+'/api/account/me',{headers:{cookie}});
  assert.equal(profile.status,200);const account=await profile.json();
  assert.equal(account.balance,110);assert.equal(account.recentMatches.length,1);
 }finally{
  await Promise.all(servers.map(server=>server.stop()));
  await rm(directory,{force:true,recursive:true});
 }
});


test('explicit stop interrupts a drain without relabelling an active round complete',async t=>{
 const h=await setup(t,{roundOptions:{seconds:30,countdown:10}});
 const a=await h.join({mode:'timed'}),sa=await h.watch(a);
 assert.equal((await h.op(a,'start-round')).status,200);
 await sa.phase('countdown');
 assert.throws(()=>h.server.beginDrain({timeoutMs:90001}),/invalid_drain_timeout/);
 const waiting=h.server.beginDrain({timeoutMs:3000});
 await h.server.stop();
 assert.deepEqual(await waiting,{status:'stopped',...noPending,active:1});
});


test('a prior unacknowledged prepare is not certified clean when drain begins later',async t=>{
 const h=await setup(t,{matchAccounts:{
  identity:()=>({rewardSeat:()=>7}),
  async start(){throw Error('fixture_lost_start_reply');},
  abortStart:()=>assert.fail('cannot presume ownership after uncertain acknowledgement'),
  record:()=>assert.fail('an unpublished prepared start cannot finalize')
 }});
 const a=await h.join({mode:'timed'}),sa=await h.watch(a);await sa.phase('waiting');
 await rejected(h.op(a,'start-round'),'start_storage_unavailable');
 assert.deepEqual(await h.server.beginDrain({timeoutMs:1000}),{status:'needs_recovery',...noPending,unconfirmedStarts:1});
 assert.equal((await sa.phase('waiting')).round.number,0);
});


test('an earlier zero-row abort is counted even when it kept the original roster response',async t=>{
 let checks=0,staged,aborted;
 const h=await setup(t,{matchAccounts:{
  identity:()=>({rewardSeat:()=>++checks===1?7:8}),
  async start(desc){staged=desc.matchId;},
  async abortStart(id){aborted=id;return 0;},
  record:()=>assert.fail('a stale prepared start cannot finalize')
 }});
 const a=await h.join({mode:'timed'}),sa=await h.watch(a);await sa.phase('waiting');
 const response=await h.op(a,'start-round');
 assert.equal(response.status,409);assert.deepEqual(await response.json(),{error:'roster_changed'});
 assert.equal(aborted,staged);
 assert.deepEqual(await h.server.beginDrain({timeoutMs:1000}),{status:'needs_recovery',...noPending,unconfirmedStarts:1});
 assert.equal((await sa.phase('waiting')).round.number,0);
});

test('explicit timed leave during an active round still preserves the departed seat in the final',async t=>{
 const h=await setup(t,{roundOptions:{seconds:.8,countdown:.15}});
 const first=await h.join({mode:'timed',nick:'First'});
 const peer=await h.join({code:first.room,nick:'Peer'});
 const [a,b]=await Promise.all([h.watch(first),h.watch(peer)]);
 await Promise.all([a.phase('waiting'),b.phase('waiting')]);
 assert.equal((await h.op(first,'start-round')).status,200);
 await b.phase('active');
 assert.equal((await h.op(first,'leave')).status,200);
 const final=(await b.phase('finished')).round;
 assert.deepEqual(final.ranking.map(p=>p.id).sort(),[first.id,peer.id].sort());
 assert.equal(final.host,peer.id);
 const rematch=await h.op(peer,'start-round');
 assert.equal(rematch.status,200);
 assert.equal((await rematch.json()).round.number,2);
});

test('host exit cancels a held preparation but transfers the next start in the same room',async t=>{
 const pending=defer(),entered=defer(),aborted=[];let prepareCount=0;
 const h=await setup(t,{matchAccounts:{
  identity:req=>({rewardSeat:()=>Number(req.headers['x-test-account'])||7}),
  async start(desc){if(++prepareCount===1){entered.resolve(desc.matchId);await pending.promise;}},
  async abortStart(id){aborted.push(id);return true;},
  async record(){return true;}
 }});
 const first=await h.join({mode:'timed',nick:'First'});
 const peer=await h.join({code:first.room,nick:'Peer'});
 const [a,b]=await Promise.all([h.watch(first),h.watch(peer)]);
 await Promise.all([a.phase('waiting'),b.phase('waiting')]);
 const starting=h.op(first,'start-round');
 const oldMatch=await entered.promise;
 try{
  assert.equal((await h.op(first,'leave')).status,200);
  assert.equal((await h.op(peer,'start-round')).status,409);
 }finally{pending.resolve();}
 const refused=await starting;
 assert.equal(refused.status,409);
 assert.equal((await refused.json()).error,'roster_changed');
 assert.deepEqual(aborted,[oldMatch]);
 // Pre-leave snapshots can still be buffered and are also "waiting".
 // Locate the post-leave roster independently, then verify its host.
 const transferred=await b.phase('waiting',packet=>!packet.players.some(p=>p.id===first.id));
 assert.deepEqual(transferred.players.map(p=>p.id),[peer.id]);
 assert.equal(transferred.round.host,peer.id);
 assert.equal((await h.op(peer,'start-round')).status,200);
 const ended=(await b.phase('finished')).round;
 assert.deepEqual(ended.ranking.map(x=>x.id),[peer.id]);
});

test('an explicit last-player leave during settlement cannot drop the pending final',async t=>{
 const entered=defer(),pending=defer(),payloads=[];
 const h=await setup(t,{maxRooms:1,matchAccounts:{
  identity:()=>({rewardSeat:()=>7}),start:()=>{},abortStart:()=>assert.fail('start already published'),
  record(payload){payloads.push(payload);entered.resolve();return pending.promise;}
 }});
 const first=await h.join({mode:'timed'}),a=await h.watch(first);
 await a.phase('waiting');
 assert.equal((await h.op(first,'start-round')).status,200);
 await entered.promise;
 try{
  assert.equal((await h.op(first,'leave')).status,200);
  const denied=await h.post('/room',{mode:'timed'});
  assert.equal(denied.status,503);
  assert.equal((await denied.json()).error,'room_limit');
 }finally{pending.resolve(true);}
 const summary=await h.server.beginDrain({timeoutMs:1800});
 assert.deepEqual(summary,{status:'drained',...noPending});
 assert.equal(payloads.length,1);
 assert.deepEqual(payloads[0].awards,[{userId:7,coins:10,seat:first.id}]);
});

test('slow SSE skips obsolete frames and a draining durable result waits for a writable stream',async t=>{
 const pending=defer(),entered=defer(),receipts=[];
 const h=await setup(t,{roundOptions:{seconds:1.55,countdown:.15},matchAccounts:{
  identity:req=>({rewardSeat:()=>Number(req.headers['x-fixture-account'])||null}),
  start:()=>{},abortStart:()=>assert.fail('unexpected abort'),
  record:(match)=>{receipts.push(match);entered.resolve();return pending.promise;}
 }});
 const join=async (data,id)=>{
  const response=await h.post('/room',data,null,{'X-Fixture-Account':String(id)});
  assert.equal(response.status,201);return response.json();
 };
 const a=await join({mode:'timed',nick:'Slow fixture'},7),b=await join({code:a.room,nick:'Fast fixture'},8);
 let blocked=false,slowPath='/room/'+a.room+'/stream';
 const slowWrites=[],fastWrites=[];
 h.server.prependListener('request',(req,res)=>{
  if(req.method!=='GET'||req.url!==slowPath)return;
  const slow=req.headers.authorization==='Bearer '+a.token;
  if(slow)Object.defineProperty(res,'writableNeedDrain',{get:()=>blocked,configurable:true});
  const write=res.write;
  res.write=function(data,...rest){
   const prefix='event: snapshot\ndata: ';
   if(typeof data==='string'&&data.startsWith(prefix)){
    const frame=JSON.parse(data.slice(prefix.length));
    (slow?slowWrites:fastWrites).push({tick:frame.tick,phase:frame.round.phase});
   }
   return write.call(this,data,...rest);
  };
 });
 const slow=await h.watch(a),fast=await h.watch(b);
 await Promise.all([slow.phase('waiting'),fast.phase('waiting')]);
 assert.equal((await h.op(a,'start-round')).status,200);
 await Promise.all([slow.phase('active'),fast.phase('active')]);
 blocked=true;
 const slowBefore=slowWrites.length,fastBefore=fastWrites.length;
 await delay(240);
 assert.equal(slowWrites.length,slowBefore,'a slow client does not queue intermediate snapshots');
 assert.ok(fastWrites.length-fastBefore>=4,'other clients still receive active frames');
 blocked=false;
 await slow.phase('active');
 // Wait for a genuinely newly sent active frame, rather than consuming a
 // frame possibly already present in the fixture reader's buffer.
 for(let i=0;slowWrites.length===slowBefore&&i<12;i++)await delay(15);
 assert.ok(slowWrites[slowBefore].tick-slowWrites[slowBefore-1].tick>=4,'next send is a current frame, not backlog');
 blocked=true;
 const drain=h.server.beginDrain({timeoutMs:4000});
 let done=false;void drain.then(()=>{done=true;});
 await entered.promise;pending.resolve();
 const healthyFinal=await fast.phase('finished');
 const healthyOffers=fastWrites.filter(f=>f.phase==='finished').length;
 await delay(140);
 assert.equal(done,false,'the still connected blocked stream has not been offered the durable final');
 assert.equal(slowWrites.some(f=>f.phase==='finished'),false);
 assert.equal(fastWrites.filter(f=>f.phase==='finished').length,healthyOffers,'do not reflood a healthy peer during drain');
 blocked=false;
 const tiredFinal=await slow.phase('finished');
 assert.deepEqual(tiredFinal.round,healthyFinal.round);
 assert.deepEqual(await drain,{status:'drained',...noPending});
 assert.equal(receipts.length,1);
});
