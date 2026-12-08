import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer,request} from 'node:https';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {makeReceivedSnapshotMeter} from '../native-pg-load-smoke/received-traffic.mjs';
import {makeSnapshotArrivalMeter} from './arrival-meter.mjs';
import {summarizePairedTiming} from './paired-timing.mjs';
import {makeRoom,addPlayer,step,snapshot} from '../../online/game.mjs';
import {roundView} from '../../online/round.mjs';
import {makeSnapshotLines} from '../../online/snapshot-transport-v2.mjs';
import {COMPACT_SNAPSHOT_V3,decodeSnapshot} from '../../online/public/snapshot-wire-v3.js';
import {BODY_POINTS,SCENE_ID,SCENE_SEED,STEP,seedLongScene,orbitControls,assertLongScene} from './long-scene-108.mjs';

const HOST='127.0.0.1',TICKS_PER_SECOND=25,SECONDS=5,PREFIX='event: snapshot\ndata: ';
const MAX_HTTP_BYTES=3*1024*1024,localTraces=new Map();
let nextLocalTrace=0;
const paced=process.argv[2]==='--paced';
const deferClose=paced&&process.argv.length===4&&process.argv[3]==='--defer-close';
assert.ok(process.argv.length===2||paced&&(process.argv.length===3||deferClose),
 'Only --paced [--defer-close] is supported by this fixed loopback fixture.');
const STEP_MS=1000/TICKS_PER_SECOND;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const sizes=nums=>{
 const sorted=nums.toSorted((a,b)=>a-b);
 return {count:nums.length,total:nums.reduce((n,x)=>n+x,0),
         p50:sorted[Math.ceil(.50*nums.length)-1],p95:sorted[Math.ceil(.95*nums.length)-1],max:sorted.at(-1)};
};
const times=(rows,size)=>Array.from({length:rows.length/size},(_,i)=>
 rows.slice(i*size,(i+1)*size).reduce((n,x)=>n+x,0));
const percent=(base,next)=>+(100*(base-next)/base).toFixed(2);
const bare=value=>{
 assert.ok(value.startsWith(PREFIX)&&value.endsWith('\n\n'));
 return value.slice(PREFIX.length,-2);
};
const packets=entity=>{
 const text=new TextDecoder('utf-8',{fatal:true}).decode(entity);
 assert.ok(text.endsWith('\n\n'));
 return text.slice(0,-2).split('\n\n').map(line=>line+'\n\n');
};

function generate(arena,seats){
 const room=makeRoom('BCDEFA',arena);
 for(let i=0;i<seats;i++){
  const p=addPlayer(room,'Fixture-'+(i+1));
  // Stable synthetic IDs of the same length as normal random IDs. The seed
  // overwrites initial placement; no random tokens are ever serialized.
  room.players.delete(p.id);p.id='s'+String(i+1).padStart(11,'0');room.players.set(p.id,p);
 }
 const route=seedLongScene(room,seats),streams={legacy:[],compact:[]},frames=[];
 let compactDeltaBodies=0;
 const foodPacking={delta:0,absolute:0};
 for(let i=0;i<TICKS_PER_SECOND*SECONDS;i++){
  orbitControls(room,route);
  step(room,STEP,1_700_000_000_000+i*40);
  assert.equal(assertLongScene(room,route),BODY_POINTS*seats);
  const original={...snapshot(room),round:roundView(room)},expected=JSON.parse(JSON.stringify(original));
  const line=makeSnapshotLines(original);
  const legacy=line(null),packed=line(COMPACT_SNAPSHOT_V3);
  assert.equal(bare(legacy),JSON.stringify(original));
  const compact=JSON.parse(bare(packed));
  assert.equal(compact.wire,COMPACT_SNAPSHOT_V3,'fixture unexpectedly used legacy fallback');
  assert.deepEqual(decodeSnapshot(compact),expected);
  assert.equal(compact.players.length,seats);
  for(const p of compact.players){
   assert.equal(Buffer.from(p.body,'base64')[0],128|BODY_POINTS);
   compactDeltaBodies++;
  }
  foodPacking[Buffer.from(compact.food,'base64')[0]&128?'delta':'absolute']++;
  frames.push(expected);streams.legacy.push(legacy);streams.compact.push(packed);
 }
 return {arena,seats,frames,streams,compactDeltaBodies,foodPacking};
}

async function emitSse(req,res,lookup){
 const frames=lookup.get(req.url);
 const trace=paced?localTraces.get(req.headers['x-qa-sse-trace']):null;
 if(req.method!=='GET'||req.socket.remoteAddress!==HOST||!frames||
  paced&&(!trace||trace.path!==req.url||trace.admitted)){
  res.writeHead(404);res.end();return;
 }
 if(trace)trace.admitted=true;
 res.sendDate=false;
 res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store','Connection':'close'});
 for(let i=0;i<frames.length;i++){
  // Leave a full gap after each send. A delayed timer does not cause a
  // catch-up burst, and measured receive bins use actual wall time.
  if(paced&&i>0)await delay(STEP_MS);
  if(res.destroyed)return;
  const send=trace?{offeredAt:performance.now(),callbackAt:null,backpressured:false}:null;
  if(send)trace.writes.push(send);
  const writable=res.write(frames[i],send?err=>{if(!err)send.callbackAt=performance.now();}:undefined);
  if(!writable){
   if(send)send.backpressured=true;
   await once(res,'drain',{signal:AbortSignal.timeout(4000)});
  }
 }
 // Diagnostic control only. Keep the final snapshot write separate
 // from the HTTP/TLS close boundary without adding any game frame.
 if(deferClose)await delay(200);
 res.end();
}

// Count and verify actual HTTP chunks, regardless of how writes, TLS
// records, and TCP callbacks got coalesced by the local Node implementation.
function verifyChunked(http,headerBytes,entity){
 let pos=headerBytes,entityAt=0,chunks=0;
 for(;;){
  const end=http.indexOf('\r\n',pos);
  assert.ok(end>=pos&&end-pos<=10);
  const size=http.subarray(pos,end).toString('ascii');
  assert.match(size,/^[0-9a-f]{1,8}$/i);
  const n=Number.parseInt(size,16);
  pos=end+2;
  if(n===0){
   assert.ok(http.subarray(pos).equals(Buffer.from('\r\n')));
   assert.equal(entityAt,entity.length);
   return chunks;
  }
  assert.ok(pos+n+2<=http.length&&entityAt+n<=entity.length);
  assert.ok(http.subarray(pos,pos+n).equals(entity.subarray(entityAt,entityAt+n)));
  assert.equal(http[pos+n],13);assert.equal(http[pos+n+1],10);
  pos+=n+2;entityAt+=n;chunks++;
 }
}

function collect(port,cert,path){
 return new Promise((resolve,reject)=>{
  const raw=[],body=[];let rawBytes=0,bodyBytes=0,verified=false;
  const measure=paced?makeReceivedSnapshotMeter():null;
  const key=paced?String(++nextLocalTrace):null,trace=paced?{path,writes:[],receives:[]}:null;
  if(trace)localTraces.set(key,trace);
  const decoder=measure?new TextDecoder('utf-8',{fatal:true}):null;
  let queued='',previousAt=null,firstAt=null;
  const r=request({hostname:HOST,port,path,ca:cert,agent:false,signal:AbortSignal.timeout(paced?12000:6000),
   ALPNProtocols:['http/1.1'],...(key?{headers:{'x-qa-sse-trace':key}}:{})},res=>{
   void (async()=>{
    assert.equal(res.statusCode,200);
    assert.equal(res.httpVersion,'1.1');
    assert.match(res.headers['content-type'],/^text\/event-stream;/);
    assert.equal(res.headers['transfer-encoding'],'chunked');
    assert.equal(res.headers['content-encoding'],undefined);
    const arrival=makeSnapshotArrivalMeter({httpVersion:res.httpVersion,contentEncoding:res.headers['content-encoding']});
    for await(const b of res){
     const at=performance.now();
     arrival.observe(b,at);
     bodyBytes+=b.length;assert.ok(bodyBytes<=MAX_HTTP_BYTES);body.push(b);
     if(measure){
      queued+=decoder.decode(b,{stream:true});
      for(let j;(j=queued.indexOf('\n\n'))>=0;){
       const packet=queued.slice(0,j+2);queued=queued.slice(j+2);bare(packet);
       firstAt??=at;previousAt=at;
       trace.receives.push(at);
       measure.record({wave:1,phase:'active',at,bytes:Buffer.byteLength(packet)});
      }
      assert.ok(queued.length<MAX_HTTP_BYTES);
     }
    }
    if(measure){
     assert.equal(queued+decoder.decode(),'');assert.notEqual(previousAt,null);
     // Close the measurement at the final fully received packet; a trailing
     // EOF delay cannot turn a partial traffic second into a complete one.
     measure.record({wave:1,phase:'finished',at:previousAt,bytes:2});
    }
    assert.ok(verified&&res.complete);
    const http=Buffer.concat(raw),entity=Buffer.concat(body);
    const sep=http.indexOf('\r\n\r\n');assert.ok(sep>0);
    const headerBytes=sep+4;
    assert.match(http.subarray(0,headerBytes).toString('ascii'),/^HTTP\/1\.1 200 /);
    const chunkFraming=rawBytes-headerBytes-bodyBytes;
    assert.ok(chunkFraming>0);
    const chunks=verifyChunked(http,headerBytes,entity);
    arrival.finish();
    const arrivalSample=arrival.summary();
    assert.equal(arrivalSample.sseBytes,entity.length);
    assert.equal(arrivalSample.unfinishedEvent,false);
    resolve({httpBytes:rawBytes,headerBytes,chunkFraming,chunks,entity,arrival:arrivalSample,
     ...(measure?{received:measure.report(),pairedTiming:summarizePairedTiming(trace.writes,trace.receives),
      writeCallbacksObserved:trace.writes.filter(row=>row.callbackAt!==null).length,
      beforeFinalSnapshot:summarizePairedTiming(trace.writes.slice(0,-1),trace.receives.slice(0,-1)),elapsedMs:Math.round((previousAt-firstAt)*10)/10}:{})});
   })().catch(error=>{r.destroy();reject(error);}).finally(()=>{if(key)localTraces.delete(key);});
  });
  r.once('error',error=>{if(key)localTraces.delete(key);reject(error);});
  r.once('socket',socket=>{
   socket.once('secureConnect',()=>{
    verified=socket.authorized&&socket.remoteAddress===HOST&&socket.alpnProtocol==='http/1.1';
    if(!verified)r.destroy(Error('localhost TLS peer not verified'));
   });
   socket.on('data',bytes=>{
    // A TLSSocket's data event is decrypted HTTP, not ciphertext on the TCP wire.
    rawBytes+=bytes.length;
    if(rawBytes>MAX_HTTP_BYTES){r.destroy(Error('fixture HTTP cap'));return;}
    raw.push(bytes);
   });
  });
  r.end();
 });
}

function analyze(result,fixture,format){
 const got=packets(result.entity),expected=fixture.streams[format];
 assert.equal(got.length,fixture.frames.length);
 // Check actual receive-side bytes, including boundary and exactly one full
 // independent normalized frame per tick, against production line output.
 assert.deepEqual(got,expected);
 assert.equal(got.reduce((n,p)=>n+Buffer.byteLength(p),0),result.entity.length);
 const sse=[],json=[];
 for(const [i,p] of got.entries()){
  const data=bare(p),raw=JSON.parse(data);
  assert.equal(raw.wire,format==='compact'?COMPACT_SNAPSHOT_V3:undefined);
  assert.deepEqual(format==='compact'?decodeSnapshot(raw):raw,fixture.frames[i]);
  json.push(Buffer.byteLength(data));sse.push(Buffer.byteLength(p));
 }
 return {jsonBody:sizes(json),sseEntity:sizes(sse),oneClientNormalized25SnapshotBuckets:sizes(times(sse,TICKS_PER_SECOND)),
  httpResponse:{bytes:result.httpBytes,headerBytes:result.headerBytes,chunkFramingBytes:result.chunkFraming,chunks:result.chunks},
  sseSha256:hash(result.entity)};
}

async function sampleMode(port,cert,prefix,fixture,format){
 const count=paced?fixture.seats:1;
 const recipients=await Promise.all(Array.from({length:count},()=>collect(port,cert,prefix+format)));
 const normalized=recipients.map(result=>analyze(result,fixture,format));
 assert.ok(normalized.every(row=>row.sseSha256===normalized[0].sseSha256));
 if(!paced)return {...normalized[0],arrival:recipients[0].arrival};
 const received=recipients.map(result=>{
  assert.equal(result.received.length,1);
  const measured=result.received[0];
  assert.equal(measured.activeSnapshotCount,fixture.frames.length);
  assert.ok(measured.bytesPerSecond.length>=4&&result.elapsedMs>=4500);
  assert.equal(measured.frameP95,normalized[0].sseEntity.p95);
  return {elapsedMs:result.elapsedMs,arrival:result.arrival,pairedTiming:result.pairedTiming,writeCallbacksObserved:result.writeCallbacksObserved,
   beforeFinalSnapshot:result.beforeFinalSnapshot,bodyPerCompletedSecond:measured.bytesPerSecond,
   p95BytesPerSecond:sizes(measured.bytesPerSecond).p95};
 });
 return {...normalized[0],receiveTime:{recipients:received,
   worstRecipientP95BytesPerSecond:Math.max(...received.map(r=>r.p95BytesPerSecond))}};
}
const scenes=[];
for(const arena of ['night','ice'])for(const seats of [2,8])scenes.push(generate(arena,seats));
const lookup=new Map();
for(const f of scenes)for(const mode of ['legacy','compact'])lookup.set('/'+f.arena+'/'+f.seats+'/'+mode,f.streams[mode]);
const precisionOnly={...scenes.at(-1).frames.at(-1),food:[[1.25,2]]};
const precisionLines=makeSnapshotLines(precisionOnly);
lookup.set('/precision-legacy',[precisionLines(null)]);
lookup.set('/precision-compact',[precisionLines(COMPACT_SNAPSHOT_V3)]);
const keyDir=await mkdtemp(join(tmpdir(),'snake-compact-bench-cert-'));
let server;
try{
 const keyPath=join(keyDir,'key.pem'),certPath=join(keyDir,'cert.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1',
  '-subj','/CN=Snake local byte fixture','-addext','subjectAltName=IP:127.0.0.1',
  '-keyout',keyPath,'-out',certPath],{stdio:'ignore',timeout:6000});
 const [key,cert]=await Promise.all([readFile(keyPath),readFile(certPath)]);
 server=createServer({key,cert,ALPNProtocols:['http/1.1'],minVersion:'TLSv1.2'},
  (req,res)=>{void emitSse(req,res,lookup).catch(error=>res.destroy(error));});
 server.listen(0,HOST);await once(server,'listening');
 assert.equal(server.address().address,HOST);
 const cases=[];
 for(const f of scenes){
  const prefix='/'+f.arena+'/'+f.seats+'/';
  const [legacy,compact]=await Promise.all(['legacy','compact'].map(mode=>
   sampleMode(server.address().port,cert,prefix,f,mode)));
  assert.ok(compact.sseEntity.total<legacy.sseEntity.total);
  cases.push({arena:f.arena,seats:f.seats,segmentsPerSeat:BODY_POINTS,compactDeltaBodies:f.compactDeltaBodies,
   compactFoodPacking:f.foodPacking,legacy,compact,
   bytesSavedPercent:{json:percent(legacy.jsonBody.total,compact.jsonBody.total),
    sseEntity:percent(legacy.sseEntity.total,compact.sseEntity.total),decryptedHttpResponse:percent(legacy.httpResponse.bytes,compact.httpResponse.bytes)}});
 }
 const [fallbackLegacy,fallbackCompact]=await Promise.all([
  collect(server.address().port,cert,'/precision-legacy'),collect(server.address().port,cert,'/precision-compact')]);
 assert.deepEqual(fallbackLegacy.entity,fallbackCompact.entity);
 assert.deepEqual(JSON.parse(bare(packets(fallbackCompact.entity)[0])),precisionOnly);
 console.log(JSON.stringify({fixture:SCENE_ID,seed:SCENE_SEED,ticksPerScene:SECONDS*TICKS_PER_SECOND,
  nonRepresentableFixture:{why:'synthetic unsupported 0.01 precision in one coordinate',offeredV3ReturnsEntireLegacyEntity:true,
   sseBytes:fallbackCompact.entity.length},
  scope:{closeControl:deferClose?'defer end for 200 ms after final offer':'end immediately after final offer',
   model:paced?'5 model seconds at 25 simulation ticks/s, emitted over paced local TLS fan-out':
     '5 model seconds at 25 simulation ticks/s, emitted as finite unpaced fixture responses',
   measured:'actual receive-side JSON/SSE and decrypted HTTP/1.1 bytes'+
     (paced?'; wall-time stream-body bins separately for each TLS recipient':''),
   excluded:'TLS record overhead, TCP/IP, retransmissions, nonloopback bandwidth, catalog DB state, app gate/negotiation, browser, release acceptance'},
  cases},null,2));
}finally{
 if(server?.listening){
  const closed=new Promise((ok,no)=>server.close(error=>error?no(error):ok()));server.closeAllConnections();await closed;
 }
 await rm(keyDir,{recursive:true,force:true});
}
