import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as turn} from 'node:timers/promises';
import {createOwnedRollbackSequencer} from './owned-rollback-gate.mjs';

const A={origin:'http://127.0.0.1:14001',instance:'A'};
const B={origin:'http://127.0.0.1:14002',instance:'B'};
const C={origin:'http://127.0.0.1:14003',instance:'A2'};
const same='5'.repeat(64),other='6'.repeat(64);
const makePark=()=>Object.freeze({phase:'blocked',origin:null,instance:null});
const failedAttempt=Object.freeze({status:'blocked',reason:'target_not_ready'});
const build=(custom={})=>{
 const parked=makePark();
 return createOwnedRollbackSequencer({
  retired:A,rejected:{...B,close:()=>true},failedRoute:()=>parked,failedAttempt,
  baselineDigest:same,verifyBaseline:()=>same,startBaseline:()=>({...C,runtimeDigest:same,ready:()=>true}),...custom
 });
};

test('restore only occurs explicitly and stays parked through rejected exit, artifact checks and A2 readiness',async()=>{
 const ended=Promise.withResolvers(),ready=Promise.withResolvers(),calls=[];
 const gate=build({
  rejected:{...B,close(){calls.push('close');return ended.promise;}},
  verifyBaseline(){calls.push('verify');return same;},
  startBaseline(){calls.push('start');return {...C,runtimeDigest:same,ready(){calls.push('ready');return ready.promise;}};}
 });
 assert.deepEqual(calls,[]);assert.deepEqual(gate.route(),{phase:'parked',origin:null,instance:null});
 const job=gate.restore();assert.equal(job,gate.restore());
 await turn();assert.deepEqual(calls,['close']);assert.equal(gate.route().origin,null);
 ended.resolve(true);await turn();
 assert.deepEqual(calls,['close','verify','start','ready']);assert.equal(gate.route().origin,null);
 ready.resolve(true);
 assert.deepEqual(await job,{status:'restored',to:'A2'});
 assert.deepEqual(gate.route(),{phase:'restored',...C});
 assert.equal(gate.restore(),job);
});

test('only an exact earlier target refusal and terminal parked ingress permit local backout',async()=>{
 for(const patch of [
  {failedAttempt:undefined,reason:'unqualified_failure'},
  {failedAttempt:{status:'blocked',reason:'source_close_unconfirmed'},reason:'unqualified_failure'},
  {failedAttempt:{status:'blocked',reason:'deadline'},reason:'unqualified_failure'},
  {failedRoute:()=>({phase:'blocked',...A}),reason:'route_not_parked'},
  {failedRoute:()=>({phase:'parked',origin:null,instance:null}),reason:'route_not_parked'},
  {failedRoute:()=>({phase:'switched',...B}),reason:'route_not_parked'}
 ]){
  const gate=build({...patch,rejected:{...B,close(){assert.fail('an unqualified attempt called close');}}});
  assert.deepEqual(await gate.restore(),{status:'blocked',reason:patch.reason});
  assert.equal(gate.route().origin,null);
 }
});

test('unknown rejected writer exit and a mismatched baseline prevent spawning any replacement',async()=>{
 for(const patch of [
  {rejected:{...B,close:()=>false},reason:'rejected_close_unconfirmed'},
  {rejected:{...B,close:()=>({ok:true})},reason:'rejected_close_unconfirmed'},
  {verifyBaseline:()=>other,reason:'baseline_mismatch'},
  {verifyBaseline:()=>null,reason:'baseline_mismatch'}
 ]){
  const gate=build({...patch,startBaseline(){assert.fail('invalid proof started A2');}});
  assert.deepEqual(await gate.restore(),{status:'blocked',reason:patch.reason});
  assert.equal(gate.route().origin,null);
 }
});

test('a live child cannot stand in for the prior immutable runtime; exact readiness must pass',async()=>{
 for(const patch of [{...C,runtimeDigest:other},{...A,runtimeDigest:same},
   {...B,runtimeDigest:same},{...C,origin:B.origin,runtimeDigest:same}]){
  const gate=build({startBaseline:()=>({...patch,ready(){assert.fail('unverified process probed');}})});
  assert.deepEqual(await gate.restore(),{status:'blocked',reason:'baseline_identity_invalid'});
  assert.equal(gate.route().origin,null);
 }
 const gate=build({startBaseline:()=>({...C,runtimeDigest:same,ready:()=>({ok:true})})});
 assert.deepEqual(await gate.restore(),{status:'blocked',reason:'baseline_not_ready'});
 assert.equal(gate.route().origin,null);
});

test('late readiness or a changed ingress cannot authorize rollback',async()=>{
 const late=Promise.withResolvers();
 const gate=build({timeoutMs:75,startBaseline:()=>({...C,runtimeDigest:same,ready:()=>late.promise})});
 const attempt=gate.restore();
 assert.deepEqual(await attempt,{status:'blocked',reason:'deadline'});
 late.resolve(true);await turn();
 assert.equal(gate.route().origin,null);assert.equal(gate.restore(),attempt);

 let observed=makePark();
 const drift=build({failedRoute:()=>observed,startBaseline:()=>({...C,runtimeDigest:same,ready(){
  observed={phase:'switched',...B};return true;
 }})});
 assert.deepEqual(await drift.restore(),{status:'blocked',reason:'route_not_parked'});
 assert.equal(drift.route().origin,null);
});

test('route change in the pre-close microtask prevents touching the former rejected instance',async()=>{
 const original=makePark(),replacement=makePark();
 let current=original,scheduled=false;
 const gate=build({
  failedRoute(){
   if(!scheduled){scheduled=true;queueMicrotask(()=>{current=replacement;});}
   return current;
  },
  rejected:{...B,close(){assert.fail('stale rollback attempted to stop B');}}
 });
 assert.deepEqual(await gate.restore(),{status:'blocked',reason:'route_not_parked'});
 assert.equal(gate.route().origin,null);
});

test('one parked readback cannot drive two competing rollback controllers in the same fixture',async()=>{
 const current=makePark(),closing=Promise.withResolvers();
 const first=build({failedRoute:()=>current,rejected:{...B,close:()=>closing.promise}});
 const second=build({failedRoute:()=>current,rejected:{...B,close(){assert.fail('duplicate close');}}});
 const pending=first.restore();
 assert.deepEqual(await second.restore(),{status:'blocked',reason:'rollback_already_claimed'});
 closing.resolve(true);
 assert.deepEqual(await pending,{status:'restored',to:'A2'});
 assert.equal(second.route().origin,null);
});
