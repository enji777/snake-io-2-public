import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const client=readFileSync(new URL('../public/client.js',import.meta.url),'utf8');
const a=client.indexOf('let portalRound=null');
const b=client.indexOf('const lessonEntry=',a);
assert.ok(a>=0&&b>a);

function rig(wide=true){
 let resets=0;
 const source=client.slice(a,b);
 const scope={$:()=>null,session:{wideTraining:wide,training:wide},wideTraining:s=>s.wideTraining&&s.training,
  document:{hidden:false},view:{x:1},pose:{x:1},frames:[{x:1}],peerTimeline:{reset(){resets++;}}};
 const code=source+`
   ({acceptPortalFrame,resetPortalTracking,portalHopLabel,
     state:()=>({round:portalRound,serial:portalSerial,snap:portalSnapPending,notice:portalArrival}),
     markDrawn:()=>{portalSnapPending=false;}})`;
 const model=runInNewContext(code,scope);
 const send=(serial,{number=1,restored=false,phase='active',alive=true,now=100,hop}={})=>
  model.acceptPortalFrame({round:{number,phase}},{portalSerial:serial,x:600,y:300,alive,...(hop===undefined?{}:{portalHop:hop})},restored,now);
 return {scope,model,send,resets:()=>resets};
}

test('live portal jump resets interpolation once; duplicate or older serial does not reset or replay',()=>{
 const r=rig();
 assert.equal(r.send(0),true);
 assert.equal(r.send(1),true);
 assert.equal(r.resets(),1);
 assert.equal(r.scope.view,null);
 assert.equal(r.scope.pose,null);
 assert.equal(r.scope.frames.length,0);
 assert.equal(r.model.state().notice.at,100);
 r.model.markDrawn();
 assert.equal(r.send(1,{now:500}),true);
 assert.equal(r.send(0,{now:600}),false);
 assert.equal(r.resets(),1);
 assert.equal(r.model.state().notice.at,100);
 assert.equal(r.model.state().serial,1);
});

test('first frame on a reloaded tab snaps to landed pose without replaying a flash',()=>{
 const r=rig();
 assert.equal(r.send(1,{restored:true}),true);
 assert.equal(r.model.state().snap,true);
 assert.equal(r.model.state().notice,null);
 r.model.markDrawn();
 assert.equal(r.send(1),true);
 assert.equal(r.resets(),1);
 assert.equal(r.model.state().notice,null);
});

test('returning stream with unseen serial snaps without visual replay; a subsequent live jump is visible',()=>{
 const r=rig();
 r.send(0);
 assert.equal(r.send(2,{restored:true}),true);
 assert.equal(r.model.state().serial,2);
 assert.equal(r.model.state().notice,null);
 r.model.markDrawn();
 assert.equal(r.send(1),false);
 assert.equal(r.send(3,{now:500}),true);
 assert.equal(r.resets(),2);
 assert.equal(r.model.state().notice.at,500);
});

test('ended round clears portal state; ordinary mode ignores wide-only fields',()=>{
 const r=rig();
 r.send(0);r.send(1);
 r.send(1,{phase:'finished'});
 assert.equal(r.model.state().notice,null);
 assert.equal(r.model.state().round,null);
 assert.equal(r.send(0,{number:2}),true);
 assert.equal(r.model.state().serial,0);
 const ordinary=rig(false);
 assert.equal(ordinary.send(4),true);
 assert.equal(ordinary.resets(),0);
 assert.equal(ordinary.model.state().notice,null);
});

test('a live direction cue is based on the exact authoritative pair, never a coordinate guess',()=>{
 const x=rig();x.send(0);
 for(const [serial,hop,label] of [
  [1,{from:'a',to:'b'},'Портал: А → Б'],
  [2,{from:'b',to:'a'},'Портал: Б → А'],
  [3,{from:'b',to:'b'},'Прыжок через портал'],
  [4,{from:'b',to:'unknown'},'Прыжок через портал'],
  [5,undefined,'Прыжок через портал']
 ]){
  assert.equal(x.send(serial,{hop}),true);
  assert.equal(x.model.portalHopLabel(x.model.state().notice.hop),label);
 }
});

test('resume or an old repeated frame never makes a direction cue replay',()=>{
 const x=rig();x.send(0);
 const hop={from:'a',to:'b'};
 x.send(2,{restored:true,hop});
 assert.equal(x.model.state().notice,null);
 x.send(2,{hop});assert.equal(x.model.state().notice,null);
 x.send(3,{hop});assert.equal(x.model.portalHopLabel(x.model.state().notice.hop),'Портал: А → Б');
 x.send(3,{hop:{from:'b',to:'a'}});
 assert.equal(x.model.portalHopLabel(x.model.state().notice.hop),'Портал: А → Б');
});
