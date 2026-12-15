import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const source=readFileSync(new URL('../public/client.js',import.meta.url),'utf8');

test('only primary mouse/pen presses capture; touch identities remain independent',()=>{
 const target=()=>({
  captures:[],events:{},disabled:false,
  addEventListener(name,fn){this.events[name]=fn;},
  setPointerCapture(id){this.captures.push(id);}
 });
 const canvas=target(),boost=target(),points=[],states=[];
 let active=false;
 const ctx={canvas,boostControl:boost,gameInputPageActive:()=>active,trackedPointer:null,boostPointer:null,session:{},spectateView:null,lesson:null,
    aim:e=>points.push(e.pointerId),syncBoostInput:()=>states.push(ctx.boostPointer)};
 const start=source.indexOf('const gameplayPress='),end=source.indexOf("document.addEventListener('visibilitychange'",start);
 assert.ok(start>=0&&end>start);
 Object.assign(ctx,{online:true,roundPlaying:()=>true,snapshot:{players:[{id:ctx.session.id,alive:true}]}});
 runInNewContext(source.slice(start,end),ctx);
 const pointer=(pointerType,button,pointerId,isPrimary=true)=>({pointerType,button,pointerId,isPrimary,cancelled:false,
   preventDefault(){this.cancelled=true;}});
 canvas.events.pointerdown(pointer('touch',0,9));
 boost.events.pointerdown(pointer('touch',0,10));
 assert.deepEqual(canvas.captures,[]);assert.deepEqual(boost.captures,[]);assert.deepEqual(states,[]);
 active=true;
 ctx.snapshot.players[0].alive=false;
 canvas.events.pointerdown(pointer('touch',0,12));
 assert.deepEqual(canvas.captures,[],'eliminated spectator cannot capture a new arena touch');
 ctx.snapshot.players[0].alive=true;
 ctx.online=false;
 canvas.events.pointerdown(pointer('touch',0,13));
 assert.deepEqual(canvas.captures,[],'offline arena cannot capture a new touch');
 ctx.online=true;
 ctx.roundPlaying=()=>false;
 canvas.events.pointerdown(pointer('touch',0,14));
 assert.deepEqual(canvas.captures,[],'countdown arena cannot capture a new touch');
 ctx.roundPlaying=()=>true;
 for(const type of ['mouse','pen'])for(const b of [1,2,5]){
  const e=pointer(type,b,1);
  canvas.events.pointerdown(e);boost.events.pointerdown(e);
  assert.equal(e.cancelled,false);
 }
 assert.deepEqual(canvas.captures,[]);assert.deepEqual(boost.captures,[]);assert.deepEqual(states,[]);
 canvas.events.pointerdown(pointer('touch',0,10));
 const second=pointer('touch',0,11,false);
 boost.events.pointerdown(second);assert.equal(second.cancelled,true);
 canvas.events.pointermove(pointer('touch',-1,10));canvas.events.pointermove(pointer('touch',-1,11,false));
 assert.deepEqual(canvas.captures,[10]);assert.deepEqual(boost.captures,[11]);assert.deepEqual(points,[10,10]);
 boost.events.pointercancel(second);
 assert.deepEqual(states,[11,null]);
 assert.equal(ctx.trackedPointer,10,'boost release must not stop another contact steering');
});

test('button-mask release while an auxiliary button is held releases only the captured mouse owner',()=>{
 const target=()=>{
  const held=new Set();
  return {events:{},released:[],disabled:false,
   addEventListener(name,fn){this.events[name]=fn;},
   setPointerCapture(id){held.add(id);},hasPointerCapture:id=>held.has(id),
   releasePointerCapture(id){held.delete(id);this.released.push(id);}
  };
 };
 const canvas=target(),boost=target(),states=[];
 const ctx={canvas,boostControl:boost,gameInputPageActive:()=>true,trackedPointer:null,boostPointer:null,session:{},spectateView:null,lesson:null,
    aim(){},hideTouchAim(){},syncBoostInput:()=>states.push(ctx.boostPointer)};
 const start=source.indexOf('const gameplayPress='),end=source.indexOf("document.addEventListener('visibilitychange'",start);
 Object.assign(ctx,{online:true,roundPlaying:()=>true,snapshot:{players:[{id:ctx.session.id,alive:true}]}});
 runInNewContext(source.slice(start,end),ctx);
 const pointer=(type,id,buttons)=>({pointerType:type,button:0,pointerId:id,buttons,preventDefault(){}});
 boost.events.pointerdown(pointer('mouse',7,1));
 boost.events.pointermove(pointer('mouse',7,3));
 assert.deepEqual(states,[7]);
 boost.events.pointermove(pointer('mouse',8,2));
 assert.deepEqual(states,[7],'unrelated pointer cannot release the active one');
 boost.events.pointermove(pointer('mouse',7,2));
 boost.events.lostpointercapture(pointer('mouse',7,2));
 assert.deepEqual(states,[7,null]);assert.deepEqual(boost.released,[7]);
 boost.events.pointerdown(pointer('touch',17,1));
 boost.events.pointermove(pointer('touch',17,0));
 assert.deepEqual(states,[7,null,17],'touch remains held regardless of emulated button mask');
 canvas.events.pointerdown(pointer('mouse',8,1));
 canvas.events.pointermove(pointer('mouse',8,2));
 assert.deepEqual(canvas.released,[8]);
 assert.equal(ctx.boostPointer,17);
});

test('mouse hover cannot steal a live touch or pen steering contact',()=>{
 const target=()=>({
  events:{},addEventListener(name,fn){this.events[name]=fn;},setPointerCapture(){}
 });
 const canvas=target(),boost=target(),points=[];
 const ctx={canvas,boostControl:boost,gameInputPageActive:()=>true,trackedPointer:null,boostPointer:null,
    session:{},spectateView:null,aim:e=>points.push(e.pointerId),hideTouchAim(){}};
 const start=source.indexOf('const gameplayPress='),end=source.indexOf("document.addEventListener('visibilitychange'",start);
 assert.ok(start>=0&&end>start);
 Object.assign(ctx,{online:true,roundPlaying:()=>true,snapshot:{players:[{id:ctx.session.id,alive:true}]}});
 runInNewContext(source.slice(start,end),ctx);
 const pointer=(pointerType,pointerId,buttons=1)=>({pointerType,pointerId,buttons,button:0});
 for(const [type,release] of [['touch','pointerup'],['pen','lostpointercapture'],['touch','pointercancel']]){
  points.length=0;
  canvas.events.pointermove(pointer('mouse',1,0));
  canvas.events.pointerdown(pointer(type,9));
  canvas.events.pointermove(pointer('mouse',1,0));
  canvas.events.pointermove(pointer('touch',7));
  canvas.events.pointermove(pointer(type,9));
  canvas.events[release](pointer(type,9,0));
  canvas.events.pointermove(pointer('mouse',1,0));
  assert.deepEqual(points,[1,9,9,1]);
 }
});

test('rotation releases touch captures without removing independent mouse and keyboard holds',()=>{
 const target=()=>({
  captures:new Set(),events:{},addEventListener(name,fn){this.events[name]=fn;},
  setPointerCapture(id){this.captures.add(id);},hasPointerCapture(id){return this.captures.has(id);},
  releasePointerCapture(id){this.captures.delete(id);}
 });
 const canvas=target(),boost=target(),states=[],keys=new Set(['Space']);
 const ctx={canvas,boostControl:boost,gameInputPageActive:()=>true,trackedPointer:null,boostPointer:null,
    trackedPointerType:null,boostPointerType:null,session:{},spectateView:null,lesson:null,aim(){},hideTouchAim(){},
    rotationEpoch:0,steeringSource:null,positionalControl:source=>source==='touch'||source==='pen',
    syncBoostInput:()=>states.push(keys.size>0||ctx.boostPointer!==null)};
 const start=source.indexOf('const gameplayPress='),end=source.indexOf("document.addEventListener('visibilitychange'",start);
 assert.ok(start>=0&&end>start);
 Object.assign(ctx,{online:true,roundPlaying:()=>true,snapshot:{players:[{id:ctx.session.id,alive:true}]}});
 runInNewContext(source.slice(start,end),ctx);
 const pointer=(pointerType,pointerId)=>({pointerType,pointerId,buttons:1,button:0,preventDefault(){}});
 canvas.events.pointerdown(pointer('touch',21));
 boost.events.pointerdown(pointer('touch',22));
 ctx.cancelRotationTouches();
 assert.equal(ctx.trackedPointer,null);assert.equal(ctx.boostPointer,null);
 assert.equal(canvas.captures.size,0);assert.equal(boost.captures.size,0);
 assert.deepEqual(states,[true,true],'the keyboard hold is still active');
 keys.clear();
 boost.events.pointerdown(pointer('mouse',23));
 ctx.cancelRotationTouches();
 assert.equal(ctx.boostPointer,23);assert.equal(boost.hasPointerCapture(23),true);
 assert.deepEqual(states,[true,true,true]);
});


test('mouse hover cannot update steering from a frozen offline or countdown view',()=>{
 const points=[],canvas={getBoundingClientRect:()=>({width:200,height:200})};
 const ctx={canvas,online:true,roundPlaying:()=>true,gameInputPageActive:()=>true,
  snapshot:{players:[{id:'p1',alive:true,x:0,y:0}]},session:{id:'p1'},view:{},pose:null,
  hideTouchAim(){},paintTouchAim(){},cameraPoint:()=>({x:20,y:10}),steeringSource:null,setAngle:x=>points.push(x)};
 const start=source.indexOf('function aim('),end=source.indexOf('// Keep independent touch contacts',start);
 assert.ok(start>=0&&end>start);
 runInNewContext(source.slice(start,end),ctx);
 ctx.online=false;ctx.aim({});
 ctx.online=true;ctx.roundPlaying=()=>false;ctx.aim({});
 ctx.roundPlaying=()=>true;ctx.aim({});
 assert.deepEqual(points,[Math.atan2(10,20)]);
});
