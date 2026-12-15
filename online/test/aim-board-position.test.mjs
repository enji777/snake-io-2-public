import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {cameraPoint} from '../public/motion.js';

const client=readFileSync(new URL('../public/client.js',import.meta.url),'utf8');
const start=client.indexOf('function hideTouchAim('),end=client.indexOf("boostControl.addEventListener('pointerdown'",start);
assert.ok(start>=0&&end>start,'pointer handler boundary is present');

function rig({viewport={left:10,top:100,width:390,height:450},
 live={...viewport},head={x:390,y:450},view={x:0,y:0,width:780,height:900},pose=null}={}){
 const commands=[],handlers=new Map(),captures=[];
 let rectReads=0,current=live;
 const scope={
  online:true,roundPlaying:()=>true,gameInputPageActive:()=>true,touchAimMarker:null,
  session:{id:'me'},spectateView:null,snapshot:{players:[{id:'me',alive:true,...head}]},
  canvas:{
   getBoundingClientRect(){rectReads++;return current;},
   addEventListener(type,handler){handlers.set(type,handler);},
   setPointerCapture(id){captures.push(id);},
  },
  cameraPoint,view,viewport,pose,trackedPointer:null,
  setAngle(angle){commands.push(angle);},
 };
 runInNewContext(client.slice(start,end),scope);
 return {
  commands,captures,scope,reads:()=>rectReads,
  rect(rect){current=rect;},
  emit(type,clientX,clientY,pointerId=1,pointerType='touch'){
   handlers.get(type)({pointerId,pointerType,clientX,clientY});
  },
 };
}

test('a same-size shift from the HUD does not create aim at the actual head',()=>{
 const x=rig();
 const moved={left:10,top:150,width:390,height:450};
 x.rect(moved);
 x.emit('pointerdown',205,375); // current head; stale top projects 100 world units away
 assert.deepEqual(x.commands,[]);
 x.emit('pointermove',245,375);
 assert.deepEqual(x.commands,[0]); // due right of the current head, not diagonally down
 assert.deepEqual(x.captures,[1]);
 assert.equal(x.reads(),2);
 assert.equal(x.scope.viewport.top,100,'no mutation of the renderer viewport cache');
});

test('CSS scaling and live horizontal position project against the rendered camera and predicted head',()=>{
 const x=rig({viewport:{left:20,top:30,width:400,height:600},
  live:{left:55,top:80,width:200,height:300},
  view:{x:240,y:160,width:480,height:720},head:{x:420,y:470},pose:{x:480,y:520}});
 x.emit('pointermove',155,195,9,'mouse');
 assert.equal(x.commands[0],-Math.PI/2);
 x.emit('pointermove',155,230,9,'mouse');
 assert.equal(x.commands.length,1,'touch/mouse dead zone remains based on the rendered head');
 assert.equal(x.reads(),2);
});

test('foreign pointers outside the board do not emit phantom aim or change capture',()=>{
 const x=rig({live:{left:10,top:150,width:390,height:450}});
 x.emit('pointerdown',205,375,1); // dead zone at the real head
 x.emit('pointerdown',510,700,2);
 x.emit('pointermove',510,700,2);
 assert.deepEqual(x.commands,[]);
 assert.equal(x.reads(),1,'foreign touches do not force a geometry read');
 assert.deepEqual(x.captures,[1]);
 // Capture still supports a deliberate drag beyond the board until cancellation.
 x.emit('pointermove',500,375,1);
 x.emit('lostpointercapture',500,375,1);
 x.emit('pointermove',500,400,1);
 assert.deepEqual(x.commands,[0]);
 assert.equal(x.reads(),2);
});

test('unavailable camera or zero-size canvas do not produce aim',()=>{
 const noCamera=rig({view:null});
 noCamera.emit('pointermove',100,200,1,'mouse');
 assert.equal(noCamera.reads(),0);
 assert.deepEqual(noCamera.commands,[]);
 const hidden=rig({live:{left:10,top:150,width:0,height:0}});
 hidden.emit('pointermove',100,200,1,'mouse');
 assert.equal(hidden.reads(),1);
 assert.deepEqual(hidden.commands,[]);
});


test('a spectator does not capture an active board press',()=>{
 const x=rig();
 x.scope.spectateView={seat:x.scope.session,id:'other'};
 x.emit('pointerdown',250,375);
 assert.deepEqual(x.captures,[]);
 assert.deepEqual(x.commands,[]);
 assert.equal(x.reads(),0);
});
