import test from 'node:test';
import assert from 'node:assert/strict';
import {streamHeartbeat,HEARTBEAT_DEADLINE_MS} from '../heartbeat.mjs';
test('each stream needs fresh server proofs, and one proof cannot renew the deadline twice',()=>{
 let sequence=1;const next=()=>String(sequence++).padStart(16,'0');
 const first=streamHeartbeat(100,{newProof:next}),second=streamHeartbeat(100,{newProof:next});
 const a=first.issue(100),b=second.issue(100);
 assert.equal(first.issue(850),null);
 assert.equal(first.acknowledge(b,300),false);
 assert.equal(first.acknowledge(a,300),true);
 assert.equal(first.acknowledge(a,310),false);
 assert.equal(first.expired(300+HEARTBEAT_DEADLINE_MS-1),false);
 assert.equal(first.expired(300+HEARTBEAT_DEADLINE_MS),true);
 assert.equal(first.issue(3301),null);
});
test('ack with a fresh later proof invalidates an older out-of-order retry',()=>{
 let sequence=1;const beat=streamHeartbeat(0,{newProof:()=>String(sequence++).padStart(16,'0')});
 const old=beat.issue(0),later=beat.issue(880);
 assert.equal(beat.acknowledge(later,1000),true);
 assert.equal(beat.acknowledge(old,1100),false);
 assert.equal(beat.expired(3999),false);
 assert.equal(beat.expired(4000),true);
});

test('real HTTP closes a silent stream and does not accept its proof after reconnect',async t=>{
 const {makeServer}=await import('../server.mjs');
 const {once}=await import('node:events');
 const server=makeServer();server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.stop());
 const base='http://127.0.0.1:'+server.address().port;
 const call=(path,opts={})=>fetch(base+path,{signal:AbortSignal.timeout(8500),...opts});
 const post=(path,data,token)=>call(path,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify(data)});
 const join=await post('/room',{mode:'sandbox',nick:'LeaseTest'});
 assert.equal(join.status,201);const actor=await join.json(),root='/room/'+actor.room;
 const observe=()=>call(root+'/stream',{headers:{authorization:'Bearer '+actor.token}});
 const stream=await observe();assert.equal(stream.status,200);
 const reader=stream.body.getReader(),dec=new TextDecoder();let pending='',proof=null,latest=null,tick=0;
 const parse=packet=>{
  if(packet.startsWith('event: heartbeat\n')&&!proof)proof=JSON.parse(packet.split('\ndata: ')[1]);
  if(packet.startsWith('event: snapshot\n')){
   const snapshot=JSON.parse(packet.split('\ndata: ')[1]);
   latest=snapshot.players.find(p=>p.id===actor.id);tick=snapshot.tick;
  }
 };
 while(!proof){
  const {done,value}=await reader.read();assert.equal(done,false);pending+=dec.decode(value,{stream:true});
  for(;;){
   const i=pending.indexOf('\n\n');if(i<0)break;
   const packet=pending.slice(0,i);pending=pending.slice(i+2);
   parse(packet);if(proof)break;
  }
 }
 const ack=await post(root+'/heartbeat',proof,actor.token);
 assert.equal(ack.status,200);await ack.arrayBuffer();const at=performance.now();
 const repeat=await post(root+'/heartbeat',proof,actor.token);assert.equal(repeat.status,409);await repeat.arrayBuffer();
 let lastInput=0,seq=0,observedBoost=false,beforeCut=0;
 try{for(;;){
  const i=pending.indexOf('\n\n');
  if(i<0){const {done,value}=await reader.read();if(done)break;pending+=dec.decode(value,{stream:true});continue;}
  parse(pending.slice(0,i));pending=pending.slice(i+2);
  if(!latest?.alive)continue;
  observedBoost ||= latest.boost;
  beforeCut=tick;
  const now=performance.now(),spent=now-at;
  if(now-lastInput<130||spent>=2900)continue;
  lastInput=now;
  const dx=512-latest.x,dy=352-latest.y;
  const angle=Math.hypot(dx,dy)>115?Math.atan2(dy,dx):Math.atan2(-dx,dy);
  const input=await post(root+'/input',{seq:++seq,angle,boost:spent>=2100},actor.token);
  assert.ok([200,409].includes(input.status));await input.arrayBuffer();
 }}catch(e){if(e.name!=='TypeError')throw e;}
 const elapsed=performance.now()-at;assert.ok(elapsed>=2750&&elapsed<5200,'observed stream cutoff '+elapsed);
 assert.equal(observedBoost,true,'test must observe an active boost before cutoff');
 const resumed=await observe();assert.equal(resumed.status,200);
 try{
  const returned=resumed.body.getReader();
  let q='';
  while(!q.split('event: snapshot\ndata: ')[1]?.includes('\n\n')){
   const {done,value}=await returned.read();assert.equal(done,false);q+=dec.decode(value,{stream:true});
  }
  const f=JSON.parse(q.split('event: snapshot\ndata: ')[1].split('\n\n')[0]);
  assert.ok(f.tick>=beforeCut);assert.equal(f.players.find(p=>p.id===actor.id)?.boost,false);
  const stale=await post(root+'/heartbeat',proof,actor.token);assert.equal(stale.status,409);await stale.arrayBuffer();
  await returned.cancel();
 }finally{if(!resumed.body.locked)await resumed.body.cancel();}
});
