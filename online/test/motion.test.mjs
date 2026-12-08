import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeControlQueue,predictPose} from '../public/motion.js';
const flush=()=>new Promise(r=>setImmediate(r));
test('first input sends immediately; newer input does not wait on a long request',async()=>{
  let t=0,jobs=[];
  const calls=[],done=[];
  const q=makeControlQueue({now:()=>t,later:(f,d)=>{jobs.push({f,d});return jobs.length},cancel:()=>{},send:v=>new Promise(r=>{calls.push(v);done.push(r)})});
  q.offer('first');await flush();assert.deepEqual(calls,['first']);
  t=10;q.offer('old');t=20;q.offer('new');
  t=52;jobs.shift().f();await flush();
  assert.deepEqual(calls,['first','new']);
  done.forEach(f=>f(true));q.stop();
});
test('control queue bounds outstanding requests',async()=>{
  let t=0;const actual=[];const q=makeControlQueue({now:()=>t,send:v=>{actual.push(v);return new Promise(()=>{});}});
  for(let i=0;i<10;i++){q.offer(i);t+=55;await flush();}
  assert.deepEqual(actual,[0,1,2]);q.stop();
});
test('prediction reacts to turn, is capped and never crosses bounds',()=>{
  const world={width:1024,height:704},p={x:1000,y:300,heading:0};
  const turn=predictPose(p,Math.PI/2,false,.08,world);
  assert.ok(turn.y>300);
  const short=predictPose(p,0,true,.12,world);
  assert.deepEqual(predictPose(p,0,true,9,world),short);
  assert.ok(short.x<=1016);
});
test('between 25 Hz snapshots, a 120 Hz animation clock gets distinct intermediate positions',async()=>{
 const {interpolationPair,interpolatePlayer,frameRate}=await import('../public/motion.js');
 const p1={x:100,y:100,alive:true},p2={x:120,y:104,alive:true};
 const frames=[{at:0,players:new Map([['a',p1]])},{at:40,players:new Map([['a',p2]])}];
 const steps=[0,1,2,3,4].map(i=>{
  const q=interpolationPair(frames,i*1000/120);
  return interpolatePlayer(q.before.players.get('a'),q.after.players.get('a'),q.mix).x;
 });
 assert.equal(new Set(steps).size,5);
 assert.equal(steps[0],100);assert.ok(steps.at(-1)<120);
 assert.equal(frameRate(120,1000),120);assert.equal(frameRate(60,1000),60);
});
test('interpolation does not bridge network stalls or respawns',async()=>{
 const {interpolationPair,interpolatePlayer}=await import('../public/motion.js');
 const a={at:0},b={at:450};assert.equal(interpolationPair([a,b],140).before,b);
 const current={x:530,y:37,alive:true};assert.equal(interpolatePlayer({x:15,y:17,alive:true},current,.2),current);
});
test('trail interpolation aligns the same tail samples rather than jittering indices',async()=>{
 const {trailOrigin}=await import('../public/motion.js');
 const prev={x:22,y:7,bodySerial:14,body:[[21,7],[15,7],[9,7]]};
 assert.deepEqual(trailOrigin(prev,{bodySerial:15},0),[22,7]);
 assert.deepEqual(trailOrigin(prev,{bodySerial:15},2),[15,7]);
});
test('the first local 120 Hz frame steers before an acknowledgement',async()=>{
 const {advanceLocal,TURN_SPEED}=await import('../public/motion.js');
 const w={width:1024,height:704};
 let p={x:300,y:300,heading:0};
 p=advanceLocal(p,Math.PI/2,false,1/120,w);
 assert.ok(p.y>300);assert.ok(Math.abs(p.heading-TURN_SPEED/120)<1e-8);
 for(let i=1;i<20;i++)p=advanceLocal(p,Math.PI/2,false,1/120,w);
 assert.ok(Math.abs(p.heading-Math.PI/2)<1e-8);
});
test('portrait camera zooms in, stays in arena, and maps the finger to world coordinates',async()=>{
 const {cameraView,cameraPoint}=await import('../public/motion.js');
 const w={width:1024,height:704};
 for(const viewport of [{width:320,height:480,portrait:true},{width:390,height:490,portrait:true},{width:430,height:550,portrait:true}]){
   const centered=cameraView(w,viewport,{x:512,y:352});
   assert.ok(centered.width<500);
   assert.ok(Math.abs(centered.width/centered.height-viewport.width/viewport.height)<1e-8);
   const v=cameraPoint(centered,{...viewport,left:13,top:21},13+viewport.width/2,21+viewport.height/2);
   assert.ok(Math.abs(v.x-512)<1e-6&&Math.abs(v.y-352)<1e-6);
   const edge=cameraView(w,viewport,{x:1024,y:704});
   assert.ok(edge.x+edge.width<=1024&&edge.y+edge.height<=704);
   const moving=cameraView(w,viewport,{x:542,y:350},centered,8.33);
   assert.ok(moving.x>centered.x&&moving.x<centered.x+30);
 }
 assert.deepEqual(cameraView(w,{width:950,height:700,portrait:false}),{x:0,y:0,width:1024,height:704,portrait:false});
});
test('wide desktop camera follows smoothly and clamps to the large arena',async()=>{
 const {cameraView}=await import('../public/motion.js');
 const w={width:1536,height:1056},v={width:1074,height:739,portrait:false,wide:true};
 const center=cameraView(w,v,{x:768,y:528});
 assert.equal(center.width,1056);
 assert.equal(center.portrait,false);
 assert.ok(Math.abs(center.width/center.height-v.width/v.height)<1e-8);
 assert.deepEqual(cameraView(w,v,undefined),center);
 const moving=cameraView(w,v,{x:816,y:511},center,16.7);
 assert.ok(moving.x>center.x&&moving.x<center.x+48);
 assert.ok(moving.y<center.y&&moving.y>center.y-17);
 for(const x of [0,1536])for(const y of [0,1056]){
   const edge=cameraView(w,v,{x,y},center,8.3);
   assert.equal(edge.x,x===0?0:w.width-edge.width);
   assert.equal(edge.y,y===0?0:w.height-edge.height);
 }
 const narrower={...v,width:999.98,height:707},wide={...narrower,height:707.01};
 const previous=cameraView(w,narrower,{x:1536,y:1056});
 const resized=cameraView(w,wide,{x:1536,y:1056},previous,0);
 assert.ok(resized.y+resized.height<=w.height);
});
test('wide aim inverts the cropped camera, including a moved canvas position',async()=>{
 const {cameraView,cameraPoint}=await import('../public/motion.js');
 const w={width:1536,height:1056},v={width:960,height:660,portrait:false,wide:true};
 const camera=cameraView(w,v,{x:1285,y:827});
 const rect={...v,top:172,left:29};
 assert.deepEqual(cameraPoint(camera,rect,rect.left,rect.top),{x:camera.x,y:camera.y});
 const target={x:1254,y:976};
 const mapped=cameraPoint(camera,rect,rect.left+(target.x-camera.x)/camera.width*rect.width,
   rect.top+(target.y-camera.y)/camera.height*rect.height);
 assert.ok(Math.abs(mapped.x-target.x)<1e-8&&Math.abs(mapped.y-target.y)<1e-8);
});
test('the wide flag preserves portrait math and absent opt-in preserves full desktop',async()=>{
 const {cameraView}=await import('../public/motion.js');
 const w={width:1536,height:1056},p={x:1000,y:640};
 const phone={width:390,height:490,portrait:true};
 assert.deepEqual(cameraView(w,{...phone,wide:true},p),cameraView(w,phone,p));
 assert.deepEqual(cameraView(w,{width:960,height:660},p),{x:0,y:0,width:1536,height:1056,portrait:false});
 assert.deepEqual(cameraView(w,{width:960,height:0,wide:true},p),{x:0,y:0,width:1536,height:1056,portrait:false});
});
test('ice steering starts gently and keeps drifting briefly after steering reverses',async()=>{
  const {steer,advanceLocal,TURN_SPEED}=await import('../public/motion.js');
  const w={width:1024,height:704},p={x:300,y:300,heading:0,spin:0};
  const night=advanceLocal(p,Math.PI/2,false,.04,w),ice=advanceLocal(p,Math.PI/2,false,.04,w,'ice');
  assert.equal(night.heading,TURN_SPEED*.04);
  assert.ok(ice.heading>0&&ice.heading<night.heading*.25&&ice.spin>0);
  let pose=p;for(let i=0;i<5;i++)pose=advanceLocal(pose,Math.PI/2,false,.04,w,'ice');
  const reverse=advanceLocal(pose,-Math.PI/2,false,.04,w,'ice');
  assert.ok(reverse.heading>pose.heading);
  assert.ok(steer(reverse.heading,reverse.spin,-Math.PI/2,.12,'ice').spin<0);
});
test('frame meter counts intervals at 60/120 Hz and discards stale estimates from interrupted streams',async()=>{
 const {makeFrameMeter}=await import('../public/motion.js');
 for(const hz of [60,120]){
  const m=makeFrameMeter();
  for(let block=0;block<2;block++){
   for(let i=0;i<hz;i++){
    const current=m.sample(1000*block+1000*i/hz);
    if(i===0&&block===0) assert.equal(current,null);
    else assert.equal(current,undefined);
   }
   assert.equal(m.sample((block+1)*1000),hz);
  }
  assert.equal(m.sample(5000),null);
  assert.equal(m.sample(5000),undefined);
  assert.equal(m.sample(5001),undefined);
  assert.equal(m.sample(4999),null);
  assert.equal(m.sample(Infinity),null);
  m.reset();assert.equal(m.sample(1),null);
 }
});
