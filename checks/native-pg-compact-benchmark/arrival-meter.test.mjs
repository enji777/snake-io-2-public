import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer,get} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {makeSnapshotArrivalMeter} from './arrival-meter.mjs';

const snapshot=payload=>Buffer.from('event: snapshot\ndata: '+JSON.stringify(payload)+'\n\n');
const packet=tick=>snapshot({tick});
const heartbeat=Buffer.from('event: heartbeat\ndata: {"nonce":"fixture-not-metrics"}\n\n');
const add=(meter,time,...chunks)=>meter.observe(Buffer.concat(chunks),time);
const count=(...chunks)=>chunks.reduce((total,chunk)=>total+chunk.length,0);

test('arrival meter timestamps completion, excludes heartbeat and partial EOF, and retains no content',()=>{
 const meter=makeSnapshotArrivalMeter({httpVersion:'1.1',contentEncoding:'gzip'});
 const first=snapshot({tick:1,nick:'Тихий synthetic-player-private'}), second=packet(2), partial=packet(3).subarray(0,-1);
 // Split a multibyte character, then mingle a heartbeat and the prefix of
 // another snapshot into the same chunk that completes the first snapshot.
 const split=first.indexOf(Buffer.from('Т'))+1;
 assert.ok(split>0);
 add(meter,100,first.subarray(0,split));
 assert.equal(meter.summary().snapshots,0);
 assert.equal(meter.summary().unfinishedEvent,true);
 add(meter,140,first.subarray(split),heartbeat,second.subarray(0,-1));
 assert.equal(meter.summary().snapshots,1);
 add(meter,190,second.subarray(-1),partial);
 const result=meter.summary();
 assert.deepEqual(result,{
  httpVersion:'1.1',contentEncoding:'gzip',snapshots:2,sseBytes:count(first,second),
  receiveGapP95Ms:50,receiveGapMaxMs:50,gapsOver120Ms:0,burstsWithin5Ms:0,unfinishedEvent:true
 });
 assert.doesNotMatch(JSON.stringify(result),/synthetic-player-private|fixture-not-metrics|nonce/);
});

test('same snapshot data distinguishes a paced receiver from clustered complete events',()=>{
 const options={httpVersion:'2.0',contentEncoding:'br'};
 const paced=makeSnapshotArrivalMeter(options), grouped=makeSnapshotArrivalMeter(options);
 const events=Array.from({length:5},(_,i)=>packet(i));
 events.forEach((frame,i)=>add(paced,i*40,frame));
 add(grouped,0,events[0]);
 add(grouped,160,heartbeat,...events.slice(1,4));
 add(grouped,165,events[4]);
 const expected={...options,snapshots:events.length,sseBytes:count(...events),unfinishedEvent:false};
 assert.deepEqual(paced.summary(),{
  ...expected,receiveGapP95Ms:40,receiveGapMaxMs:40,gapsOver120Ms:0,burstsWithin5Ms:0
 });
 assert.deepEqual(grouped.summary(),{
  ...expected,receiveGapP95Ms:160,receiveGapMaxMs:160,gapsOver120Ms:1,burstsWithin5Ms:3
 });
});

test('finish distinguishes an incomplete UTF-8 suffix from a completed frame',()=>{
 const meter=makeSnapshotArrivalMeter({httpVersion:'private-fixture-header-value',contentEncoding:'private-fixture-header-value'});
 const complete=packet(1);
 add(meter,100,complete,Buffer.from([0xe2]));
 assert.equal(meter.summary().unfinishedEvent,false,'incomplete code point has not been emitted by decoder');
 meter.finish();
 meter.finish();
 assert.deepEqual(meter.summary(),{
  httpVersion:'unknown',contentEncoding:'other',snapshots:1,sseBytes:count(complete),
  receiveGapP95Ms:null,receiveGapMaxMs:null,gapsOver120Ms:0,burstsWithin5Ms:0,unfinishedEvent:true
 });
 assert.throws(()=>add(meter,150,packet(2)),/owned_sse_arrival_sample_invalid/);
});

test('complete snapshots are distinguished from transport chunks over bounded loopback HTTP', {timeout:3000}, async t=>{
 const first=packet(1),second=packet(2),third=packet(3), fourth=packet(4);
 let letServerProceed, firstArrived;
 const proceed=new Promise(resolve=>{letServerProceed=resolve;});
 const received=new Promise(resolve=>{firstArrived=resolve;});
 const server=createServer(async(_req,res)=>{
  res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store, no-transform'});
  res.write(first.subarray(0,-1));
  await proceed; // Client has observed the prefix before completing it.
  if(res.destroyed)return;
  res.write(first.subarray(-1));
  await received; // Prevent scheduler delays from coalescing both waits.
  await delay(155);
  if(!res.destroyed)res.end(Buffer.concat([heartbeat,second,third,fourth,packet(5).subarray(0,-1)]));
 });
 t.after(async()=>{
  letServerProceed();
  firstArrived();
  const closed=once(server,'close');
  server.close();
  server.closeAllConnections();
  await closed;
 });
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 const result=await new Promise((resolve,reject)=>{
  const req=get({host:'127.0.0.1',port:server.address().port,path:'/',agent:false,signal:AbortSignal.timeout(2000)},res=>{
   const meter=makeSnapshotArrivalMeter({httpVersion:res.httpVersion,contentEncoding:res.headers['content-encoding']});
   let gotPartial=false;
   res.on('data',chunk=>{
    try{
     meter.observe(chunk,performance.now());
     if(!gotPartial){
      gotPartial=true;
      assert.equal(meter.summary().snapshots,0);
      assert.equal(meter.summary().unfinishedEvent,true);
      letServerProceed();
     }else if(meter.summary().snapshots===1)firstArrived();
    }catch(error){reject(error);req.destroy();}
   });
   res.on('end',()=>resolve(meter.summary()));
   res.on('error',reject);
  });
  req.on('error',reject);
 });
 assert.equal(result.httpVersion,'1.1');
 assert.equal(result.contentEncoding,'identity');
 assert.equal(result.snapshots,4);
 assert.equal(result.sseBytes,count(first,second,third,fourth));
 assert.equal(result.gapsOver120Ms,1);
 assert.equal(result.burstsWithin5Ms,2);
 assert.equal(result.unfinishedEvent,true);
});
