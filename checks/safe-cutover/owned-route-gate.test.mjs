import assert from 'node:assert/strict';
import test from 'node:test';
import {setImmediate as turn} from 'node:timers/promises';
import {createOwnedRouteSequencer} from './owned-route-gate.mjs';

const A='http://127.0.0.1:11001',B='http://127.0.0.1:11002';
const clean={status:'drained',active:0,preparing:0,settling:0,unconfirmedStarts:0};
const owner={instance:'owner-a',origin:A,beginDrain:async()=>clean,close:async()=>true};
const candidate={instance:'owner-b',origin:B,ready:async()=>true};
const build=({source=owner,startTarget=async()=>candidate,timeoutMs=3000}={})=>
 createOwnedRouteSequencer({source,startTarget,timeoutMs});
const expect=(gate,phase,origin,instance)=>assert.deepEqual(gate.route(),{phase,origin,instance});

test('keeps routing on the owner through drain, then parks until verified exit and new readiness',async()=>{
 const drain=Promise.withResolvers(),close=Promise.withResolvers(),target=Promise.withResolvers(),ready=Promise.withResolvers(),calls=[];
 const gate=build({source:{...owner,beginDrain(){calls.push('drain');return drain.promise;},close(){calls.push('close');return close.promise;}},
  startTarget(){calls.push('spawn');return target.promise;}});
 expect(gate,'serving',A,'owner-a');
 assert.ok(Object.isFrozen(gate.route()));
 const run=gate.switch();assert.equal(gate.switch(),run);
 await turn();
 expect(gate,'draining',A,'owner-a');assert.deepEqual(calls,['drain']);
 drain.resolve(clean);await turn();
 expect(gate,'parked',null,null);assert.deepEqual(calls,['drain','close']);
 close.resolve(true);await turn();
 expect(gate,'parked',null,null);assert.deepEqual(calls,['drain','close','spawn']);
 target.resolve({...candidate,ready(){calls.push('ready');return ready.promise;}});await turn();
 expect(gate,'parked',null,null);assert.deepEqual(calls,['drain','close','spawn','ready']);
 ready.resolve(true);
 assert.deepEqual(await run,{status:'switched',from:'owner-a',to:'owner-b'});
 expect(gate,'switched',B,'owner-b');
 assert.equal(gate.switch(),run);
});

test('noncertified, partial or uncertain drains never stop old source or launch a new owner',async()=>{
 for(const bad of [null,'drained',{status:'drained'}, {...clean,settling:1},
   {...clean,unconfirmedStarts:1},{...clean,preparing:-1},{...clean,active:'0'}, {...clean,status:'deadline'},
   {...clean,status:'needs_recovery'},Object.create(clean)]){
  const gate=build({source:{...owner,beginDrain:()=>bad,close(){assert.fail('old source closed');}},
   startTarget(){assert.fail('new source started');}});
  assert.deepEqual(await gate.switch(),{status:'blocked',reason:'drain_unconfirmed'});
  expect(gate,'blocked',A,'owner-a');
 }
});

test('unknown exit and exceptions keep ingress parked instead of automatically rolling back',async()=>{
 for(const [close,reason] of [[()=>false,'source_close_unconfirmed'],[()=>({ok:true}),'source_close_unconfirmed'],[()=>{throw Error('fixture not closed');},'close_error']]){
  const gate=build({source:{...owner,close},startTarget(){assert.fail('new source started');}});
  assert.deepEqual(await gate.switch(),{status:'blocked',reason});
  expect(gate,'blocked',null,null);
 }
});

test('an invalid replacement identity or missing strict readiness does not activate traffic',async()=>{
 for(const candidateResult of [null,{...candidate,origin:A},{...candidate,instance:owner.instance},
   {...candidate,origin:'http://127.0.0.1:11002/'},{...candidate,origin:'http://example.invalid:11002'},
   {...candidate,origin:'http://127.0.0.1:99999'},{...candidate,ready:true}]){
  const gate=build({startTarget:()=>candidateResult});
  assert.deepEqual(await gate.switch(),{status:'blocked',reason:'target_identity_invalid'});
  expect(gate,'blocked',null,null);
 }
 for(const invalid of [null,false,1,'true',{ready:true}]){
  const gate=build({startTarget:()=>({...candidate,ready:()=>invalid})});
  assert.deepEqual(await gate.switch(),{status:'blocked',reason:'target_not_ready'});
  expect(gate,'blocked',null,null);
 }
});

test('late readiness after deadline cannot open ingress; one abort and no retry',async()=>{
 const ready=Promise.withResolvers();let seen=0,aborts=0;
 const gate=build({timeoutMs:85,startTarget:()=>({...candidate,ready({signal}){
  seen++;signal.addEventListener('abort',()=>aborts++,{once:true});
  return ready.promise;
 }})});
 const job=gate.switch();
 assert.deepEqual(await job,{status:'blocked',reason:'deadline'});
 expect(gate,'blocked',null,null);
 ready.resolve(true);await turn();
 expect(gate,'blocked',null,null);
 assert.equal(gate.switch(),job);assert.deepEqual({seen,aborts},{seen:1,aborts:1});
});

test('an overlong synchronous drain return cannot advance ahead of a pending timer callback',async()=>{
 let received;
 const gate=build({timeoutMs:15,source:{...owner,beginDrain({signal}){
  received=signal;
  const until=performance.now()+28;
  while(performance.now()<until){}
  return clean;
 },close(){assert.fail('expired drain advanced');}},startTarget(){assert.fail('expired drain spawned');}});
 assert.deepEqual(await gate.switch(),{status:'blocked',reason:'deadline'});
 assert.ok(received?.aborted);
 expect(gate,'blocked',A,'owner-a');
});

test('configuration permits only an explicit numeric loopback source and bounded deadline',()=>{
 for(const origin of [undefined,'http://localhost:11001','http://127.0.0.1:011001','https://127.0.0.1:11001','http://127.0.0.1:11001/a'])
  assert.throws(()=>build({source:{...owner,origin}}),/invalid_local_cutover_fixture/);
 for(const timeoutMs of [0,90001,NaN,'9000'])assert.throws(()=>build({timeoutMs}),/invalid_local_cutover_timeout/);
});

test('late async answers at earlier stages cannot cause a source stop, launch, or readiness check',async()=>{
 for(const phase of ['drain','close','start']){
  const held=Promise.withResolvers(),calls=[];
  const visit=(name,value)=>{calls.push(name);return phase===name?held.promise:value;};
  const gate=build({timeoutMs:65,source:{...owner,beginDrain:()=>visit('drain',clean),close:()=>visit('close',true)},
   startTarget:()=>visit('start',{...candidate,ready:()=>visit('ready',true)})});
  const expected=['drain','close','start'].slice(0,['drain','close','start'].indexOf(phase)+1);
  assert.deepEqual(await gate.switch(),{status:'blocked',reason:'deadline'});
  assert.deepEqual(calls,expected);
  const parked=phase==='drain'?[A,'owner-a']:[null,null];
  expect(gate,'blocked',...parked);
  held.resolve(phase==='drain'?clean:phase==='close'?true:candidate);await turn();
  assert.deepEqual(calls,expected);
  expect(gate,'blocked',...parked);
 }
});
