import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import test from 'node:test';
import {setImmediate as flush} from 'node:timers/promises';
import {DAILY_REWARD_POLICY} from '../match-final.mjs';
import {claimPostgresMatchAuthority} from './match-authority.mjs';

// Reject overlap as a future single-flight driver would, even on a probe.
// No actual PostgreSQL instance, sockets, or wall-time sleeps.
class SingleFlightClient extends EventEmitter{
 calls=[];
 releases=[];
 current=null;
 query(sql,values=[]){
  assert.equal(this.current,null,'already-running driver query');
  assert.equal(this.releases.length,0,'query after destroying the owner checkout');
  const kind=sql.includes('claim_match_authority_v1')?'claim':
   sql.includes('begin_timed_match_v1')?'start':
   sql.includes('finalize_timed_match_v1')?'final':
   sql.includes('abort_timed_start_v1')?'abort':
   sql==='SELECT pg_backend_pid() AS pid'?'probe':null;
  assert.ok(kind,'unknown authority SQL');
  this.calls.push({kind,values});
  if(kind==='claim')return Promise.resolve({rows:[{pid:42,result:0}]});
  const deferred=Promise.withResolvers();
  this.current={kind,...deferred};
  return deferred.promise.finally(()=>{this.current=null;});
 }
 result(kind,rows){
  assert.equal(this.current?.kind,kind,'expected one active matching driver query');
  this.current.resolve({rows});
 }
 fail(kind,error){
  assert.equal(this.current?.kind,kind,'expected one active matching driver query');
  this.current.reject(error);
 }
 release(destroy){
  this.releases.push(destroy);
 }
}
const descriptor=(index=1)=>({
 matchId:'match-000'+index,room:'ABC234',round:index,arena:'ice',seed:42,
 rulesVersion:'online-rules-v1',roster:[{seat:'player-001',account:7}]
});
const final=matchId=>({
 matchId,arena:'ice',cause:'time',rewardPolicy:DAILY_REWARD_POLICY,finishedAt:123,
 ranking:[{id:'player-001',nick:'fixture',score:4,rank:1}],awards:[{userId:7,coins:10,seat:'player-001'}]
});
const kinds=holder=>holder.calls.map(x=>x.kind);
const lostError={message:'authority_lost'};

async function fixture(t,opts={}){
 t.mock.timers.enable({apis:['setTimeout']});
 const holder=new SingleFlightClient(),losses=[];
 let checkoutCount=0;
 const pool={options:{max:2},connect:async()=>{checkoutCount++;return holder;}};
 const authority=await claimPostgresMatchAuthority(pool,{
  authorityProbeIntervalMs:25,authorityProbeTimeoutMs:100,
  onAuthorityLost:error=>losses.push(error),...opts
 });
 t.after(()=>authority.close());
 assert.equal(checkoutCount,1);
 return {holder,authority,losses};
}

test('one holder dispatches start, final, scheduled probe and abort in exact FIFO order',async t=>{
 const {holder,authority,losses}=await fixture(t);
 const {matchId}=descriptor();
 const started=authority.start(descriptor());
 const finalized=authority.finalize(final(matchId));
 t.mock.timers.tick(25);
 const aborted=authority.abort(matchId);
 assert.deepEqual(kinds(holder),['claim','start']);
 holder.result('start',[{result:true}]);
 await started;await flush();
 assert.deepEqual(kinds(holder),['claim','start','final']);
 holder.result('final',[{result:'committed'}]);
 assert.equal(await finalized,'committed');await flush();
 assert.deepEqual(kinds(holder),['claim','start','final','probe']);
 holder.result('probe',[{pid:42}]);await flush();
 assert.deepEqual(kinds(holder),['claim','start','final','probe','abort']);
 holder.result('abort',[{result:1}]);
 assert.equal(await aborted,1);
 const [epoch]=holder.calls[0].values;
 for(const {values} of holder.calls.filter(c=>c.kind!=='probe'))assert.equal(values[0],epoch);
 assert.equal(JSON.parse(holder.calls[1].values[2]).owner,epoch);
 assert.equal(authority.available(),true);
 assert.deepEqual(losses,[]);
});

test('queued probe still expires from scheduling time and late owner write cannot succeed',async t=>{
 const {holder,authority,losses}=await fixture(t);
 const active=assert.rejects(authority.start(descriptor()),lostError);
 const waitingFinal=assert.rejects(authority.finalize(final(descriptor().matchId)),lostError);
 t.mock.timers.tick(25);
 const waitingAbort=assert.rejects(authority.abort(descriptor().matchId),lostError);
 t.mock.timers.tick(99);await flush();
 assert.equal(authority.available(),true);
 assert.deepEqual(losses,[]);
 assert.deepEqual(kinds(holder),['claim','start']);
 t.mock.timers.tick(1);await flush();
 await Promise.all([waitingFinal,waitingAbort]);
 assert.equal(authority.available(),false);
 assert.deepEqual(losses.map(x=>x.reason),['probe_timeout']);
 // Even a later *successful* response from the old DB owner is unsafe.
 holder.result('start',[{result:true}]);await active;
 t.mock.timers.tick(250);await flush();
 assert.deepEqual(kinds(holder),['claim','start']);
 assert.deepEqual(losses.map(x=>x.reason),['probe_timeout']);
});

test('fatal rejection fences queued operations before the FIFO dispatches another query',async t=>{
 const {holder,authority,losses}=await fixture(t);
 const error=Object.assign(Error('backend stopped'),{code:'57P01'});
 const active=assert.rejects(authority.start(descriptor()),{code:'57P01'});
 const waiting=assert.rejects(authority.abort(descriptor().matchId),lostError);
 holder.fail('start',error);
 await Promise.all([active,waiting]);await flush();
 assert.deepEqual(losses.map(x=>x.reason),['connection_lost']);
 assert.equal(authority.available(),false);
 assert.deepEqual(kinds(holder),['claim','start']);
});

test('mismatched probe PID fences a later write without dispatching it',async t=>{
 const {holder,authority,losses}=await fixture(t);
 t.mock.timers.tick(25);
 const waiting=assert.rejects(authority.start(descriptor()),lostError);
 assert.deepEqual(kinds(holder),['claim','probe']);
 holder.result('probe',[{pid:99}]);
 await waiting;await flush();
 assert.deepEqual(losses.map(x=>x.reason),['backend_changed']);
 assert.deepEqual(kinds(holder),['claim','probe']);
 assert.equal(authority.available(),false);
});

test('explicit close immediately rejects not-dispatched work, destroys the owner once and never notifies supervision',async t=>{
 const {holder,authority,losses}=await fixture(t);
 const active=assert.rejects(authority.start(descriptor()),lostError);
 const waiting=assert.rejects(authority.abort(descriptor().matchId),lostError);
 t.mock.timers.tick(25);
 authority.close();authority.close();
 await waiting;
 assert.deepEqual(holder.releases,[true]);
 assert.equal(authority.available(),false);
 holder.result('start',[{result:true}]);await active;
 t.mock.timers.tick(400);await flush();
 assert.deepEqual(kinds(holder),['claim','start']);
 assert.deepEqual(losses,[]);
});

test('ordinary SQL rejection preserves authority and advances the next queued operation',async t=>{
 const {holder,authority,losses}=await fixture(t);
 const active=assert.rejects(authority.start(descriptor()),{code:'23514'});
 const waiting=authority.start(descriptor(2));
 holder.fail('start',Object.assign(Error('fixture constraint'),{code:'23514'}));
 await active;await flush();
 assert.deepEqual(kinds(holder),['claim','start','start']);
 holder.result('start',[{result:true}]);await waiting;
 assert.equal(authority.available(),true);
 assert.deepEqual(losses,[]);
});

test('one bounded-by-room application wave can enqueue 32 starts with zero overlapping dispatch',async t=>{
 const {holder,authority}=await fixture(t);
 const starts=Array.from({length:32},(_,index)=>authority.start(descriptor(index+1)));
 for(let i=0;i<32;i++){
  assert.equal(holder.calls.length,i+2);
  assert.equal(holder.calls.at(-1).values[1],descriptor(i+1).matchId);
  holder.result('start',[{result:true}]);await starts[i];await flush();
 }
 assert.equal(holder.calls.length,33);
 assert.equal(authority.available(),true);
});
