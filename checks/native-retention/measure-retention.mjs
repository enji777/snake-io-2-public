// QA-only: 100-cycle retention sampler. Never load the shipping server with this hook.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import {request} from 'node:http';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {performance} from 'node:perf_hooks';
import {setTimeout as delay} from 'node:timers/promises';

const HOST='127.0.0.1', LANES=16, HEALTH_MS=5000, WARM=8;
assert.equal(process.argv.length,2,'fixed local sampler takes no host or connection input');
const cycles=Number(process.env.SNAKE_QA_RETENTION_CYCLES??4);
assert.ok([4,100].includes(cycles),'use 4-cycle smoke or explicit 100-cycle experiment');
if(cycles===100)assert.equal(process.env.SNAKE_QA_RETENTION_LONG,'1','explicit run guard');
assert.equal(typeof global.gc,'function','launch standalone Node with --expose-gc');
const targets=cycles===100?[0,25,50,75,100]:[0,2,4];
const metadataKey=Symbol.for('snake.qa.retention.v1');
const onlineUrl=new URL('../../online/server.mjs',import.meta.url).href;
const unifiedUrl=new URL('../../server.mjs',import.meta.url).href;
const raw=readFileSync(new URL(onlineUrl),'utf8');
const sha256=createHash('sha256').update(raw).digest('hex');
const anchor='  return server;\n}\nif(process.argv[1]';
const fitted=String.raw`  Object.defineProperty(server,Symbol.for('snake.qa.retention.v1'),{value:()=>{
    let seats=0,playerStreams=0,pendingFinals=0,starting=0,active=0;
    for(const room of rooms.values()){
     seats+=room.players.size;
     pendingFinals+=Number(Boolean(room.pendingFinal));
     starting+=Number(Boolean(room.starting));
     active+=Number(['countdown','active'].includes(room.round?.phase));
     for(const p of room.players.values())playerStreams+=p.streams.size;
    }
    let sseListeners=0;
    for(const stream of resStreams)for(const e of stream.eventNames())sseListeners+=stream.listenerCount(e);
    return {rooms:rooms.size,seats,sse:resStreams.size,playerStreams,sseListeners,pendingFinals,starting,active,joinLimitKeys:joinLimits.size};
  }});
`;
assert.equal(raw.split(anchor).length,2,'retention probe anchor changed; review exact source');
let hit=0;
const hook=registerHooks({load(url,ctx,next){
 if(url!==onlineUrl)return next(url,ctx);
 const r=next(url,ctx);
 const source=typeof r.source==='string'?r.source:Buffer.from(r.source).toString('utf8');
 assert.equal(source,raw,'loader source not the reviewed candidate');
 hit++;return {...r,source:source.replace(anchor,fitted+anchor)};
}});
let makeUnifiedServer;
try{({makeUnifiedServer}=await import(unifiedUrl));}finally{hook.deregister();}
assert.equal(hit,1,'expected exactly one QA telemetry hook');

const abort=new AbortController(),sockets=new Set(),pumps=new Set(),errors=[];
const app=makeUnifiedServer({dbPath:':memory:',maxRooms:2,maxPlayers:2,sessionMs:360,
 emptyMs:410,quickLeaseMs:1200,roundOptions:{seconds:.16,countdown:.16},onError:e=>errors.push(e.name)});
assert.equal(typeof app[metadataKey],'function','telemetry probe not installed');
const readProbe=()=>app[metadataKey]();
app.on('connection',socket=>{sockets.add(socket);socket.once('close',()=>sockets.delete(socket));});
const bound=once(app,'listening');app.listen(0,HOST);await bound;
const port=app.address().port;
const guard=setTimeout(()=>{console.error('retention QA watchdog expired');abort.abort();void app.stop();},cycles===100?155000:25000);
let lane=0,doneTimed=0,doneQuick=0,rounds=0,confirmedHeartbeats=0;
const print=x=>console.log(JSON.stringify({utc:new Date().toISOString(),...x}));
const memory=[];
function pathOf(a,part){return '/room/'+a.room+'/'+part;}
async function waitFor(get,label,timeout=HEALTH_MS){
 const end=performance.now()+timeout;
 do{
  abort.signal.throwIfAborted();const x=get();if(x)return x;await delay(12);
 }while(performance.now()<end);
 throw Error('timeout '+label);
}
function http(path,{address,body,token,open=false,local}={}){
 return new Promise((resolve,reject)=>{
  const data=body===undefined?undefined:JSON.stringify(body);
  const signal=AbortSignal.any([abort.signal,...(local?[local]:[]),...(open?[]:[AbortSignal.timeout(3000)])]);
  const r=request({host:HOST,port,path,agent:false,localAddress:address,signal,method:data===undefined?'GET':'POST',
   headers:{...(data===undefined?{}:{'content-type':'application/json','content-length':Buffer.byteLength(data)}),
    ...(token?{authorization:'Bearer '+token}:{})}},async res=>{
   if(open&&res.statusCode===200){resolve(res);return;}
   try{
    let bytes=0;const parts=[];
    for await(const b of res){bytes+=b.length;assert.ok(bytes<=65536,'unexpected HTTP body length');parts.push(b);}
    resolve({code:res.statusCode,json:JSON.parse(Buffer.concat(parts).toString())});
   }catch(e){reject(e);}
  });
  r.once('error',reject);r.end(data);
 });
}
function must(res,code,label){
 assert.equal(res.code,code,label+' '+(res.json?.error??''));return res.json;
}
async function enter(mode,arena,room){
 const address='127.79.1.'+(lane++%LANES+1);
 const r=await http('/room',{address,body:{mode,arena,nick:'retention-QA',...(room?{code:room}:{})}});
 return {...must(r,201,'join'),address,proofs:0};
}
const op=(a,part,body,local)=>http(pathOf(a,part),{address:a.address,token:a.token,body,local});
async function watch(a){
 const c=new AbortController(),deadline=setTimeout(()=>c.abort(),3500);a.controller=c;
 let res;try{res=await http(pathOf(a,'stream'),{address:a.address,token:a.token,open:true,local:c.signal});}
 finally{clearTimeout(deadline);}
 assert.ok(res.on,'SSE did not open');
 const d=new TextDecoder();let q='',proof=null,inflight=false;
 async function sendProof(){
  if(inflight||!proof||a.closing||c.signal.aborted)return;
  inflight=true;const next=proof;proof=null;
  try{
   must(await op(a,'heartbeat',{proof:next},c.signal),200,'heartbeat');a.proofs++;confirmedHeartbeats++;
  }catch(error){if(!a.closing&&!c.signal.aborted){a.error=error;c.abort();}}
  finally{inflight=false;if(proof)void sendProof();}
 }
 a.reader=(async()=>{
  for await(const b of res){
   q+=d.decode(b,{stream:true});
   for(;;){
    const i=q.indexOf('\n\n');if(i<0)break;
    const frame=q.slice(0,i);q=q.slice(i+2);
    const m=/^event: (welcome|snapshot|heartbeat)\ndata: (.+)$/.exec(frame);if(!m)continue;
    const obj=JSON.parse(m[2]);
    if(m[1]==='welcome')assert.equal(obj.id,a.id);
    if(m[1]==='heartbeat'){proof=obj.proof;void sendProof();}
    if(m[1]==='snapshot')a.frame=obj;
   }
   assert.ok(q.length<65536,'unexpected SSE tail');
  }
 })().catch(error=>{if(!a.closing&&!c.signal.aborted&&!abort.signal.aborted)a.error=error;}).finally(()=>{a.ended=true;});
 pumps.add(a.reader);void a.reader.finally(()=>pumps.delete(a.reader));
 await watchFor(a,()=>a.frame&&a.proofs>0,'first snapshot and acknowledged proof');
}
function watchFor(a,get,label){
 return waitFor(()=>{
  if(a.error||a.ended)throw a.error??Error(label+' unexpected closed stream');
  return get();
 },label);
}
const final=(a,n)=>watchFor(a,()=>a.frame?.round?.phase==='finished'&&a.frame.round.number===n&&a.frame.round,'final');
async function ends(a,b,n,measured){
 const [x,y]=await Promise.all([final(a,n),final(b,n)]);
 assert.deepEqual(x,y);assert.deepEqual(x.ranking.map(p=>p.id).sort(),[a.id,b.id].sort());
 if(measured)rounds++;
}
function destroy(a){a.closing=true;a.controller.abort();return a.reader;}
async function noLive(){
 await waitFor(()=>{
  const m=readProbe();
  return !m.rooms&&!m.seats&&!m.sse&&!m.playerStreams&&!m.sseListeners&&!m.pendingFinals&&!m.starting&&!m.active&&
   sockets.size===0&&pumps.size===0;
 },'quiescent cleanup');
}
async function quick(arena,measured){
 const a=await enter('quick',arena);await watch(a);
 const b=await enter('quick',arena);assert.equal(b.room,a.room);await watch(b);
 await ends(a,b,1,measured);
 // A genuine next-search exit via POST leave on the finished quick room.
 a.closing=b.closing=true;
 must(await op(a,'leave',{}),200,'quick leave');
 must(await op(b,'leave',{}),200,'quick leave');
 await Promise.all([a.reader,b.reader]);a.controller.abort();b.controller.abort();
 await noLive();
 return a.room;
}
async function cycle(i,measured){
 const arena=Math.floor(i/2)%2?'ice':'night';
 if(i%2===0){
  const first=await quick(arena,measured);
  const second=await quick(arena,measured);
  assert.notEqual(first,second,'quick rematch must use a new room');
  if(measured)doneQuick++;
 }else{
  const a=await enter('timed',arena);await watch(a);
  const b=await enter('timed',arena,a.room);await watch(b);
  must(await op(a,'start-round',{}),200,'start timed');await ends(a,b,1,measured);
  must(await op(a,'start-round',{}),200,'rematch timed');await ends(a,b,2,measured);
  // Regular timed has no /leave mutation; UI disconnects by closing the SSE.
  await Promise.all([destroy(a),destroy(b)]);await noLive();
  if(measured)doneTimed++;
 }
}
const resources=()=>{
 const result={};
 for(const n of process.getActiveResourcesInfo())if(/TCP|TLS|Timeout/.test(n))result[n]=(result[n]??0)+1;
 return result;
};
const listenerCount=()=>app.eventNames().reduce((n,e)=>n+app.listenerCount(e),0);
const median=values=>values.toSorted((a,b)=>a-b)[Math.floor(values.length/2)];
async function sample(i){
 await noLive();
 const data=[];
 for(let n=0;n<3;n++){
  global.gc();await delay(45);global.gc();
  const values=process.memoryUsage();
  data.push({heap:values.heapUsed,rss:values.rss,external:values.external,arrayBuffers:values.arrayBuffers});
 }
 const snap={cycle:i,heapBytes:median(data.map(x=>x.heap)),rssBytes:median(data.map(x=>x.rss)),
  externalBytes:median(data.map(x=>x.external)),arrayBufferBytes:median(data.map(x=>x.arrayBuffers)),
  heapSpanBytes:Math.max(...data.map(x=>x.heap))-Math.min(...data.map(x=>x.heap)),
  listeners:listenerCount(),resources:resources(),transportSockets:sockets.size,runnerReaders:pumps.size,fixture:readProbe()};
 assert.ok(snap.fixture.joinLimitKeys<=LANES,'unexpected growth in join limiter keys');
 if(memory.length){
  const previous=memory[0];
  assert.equal(snap.listeners,previous.listeners,'server listener count changed');
  for(const key of new Set([...Object.keys(previous.resources),...Object.keys(snap.resources)]))
   assert.ok((snap.resources[key]??0)<=(previous.resources[key]??0),'active resources grew: '+key);
 }
 memory.push(snap);print({phase:'checkpoint',...snap});
}
try{
 print({phase:'configuration',cycles,warmupCycles:WARM,fixtureOnly:true,platform:process.platform,node:process.version,
  candidateOnlineServerSha256:sha256,bothArenas:true,measuredRoundsPerCycle:2,acceleratedTtlMs:360,acceleratedEmptyMs:410,
  sqlite:':memory:',limits:'16 bounded aliases, one small room at a time; no scope outside 127/8'});
 for(let i=0;i<WARM;i++)await cycle(i,false);
 assert.equal(readProbe().joinLimitKeys,LANES,'warm-up must populate known capped join-rate keys');confirmedHeartbeats=0;
 await sample(0);
 for(let i=0;i<cycles;i++){await cycle(i,true);if(targets.includes(i+1))await sample(i+1);}
 assert.equal(rounds,cycles*2);assert.equal(doneTimed+doneQuick,cycles);
 assert.ok(confirmedHeartbeats>=doneQuick*4+doneTimed*2,'each measured real stream needs a heartbeat acknowledgement');
 assert.equal(errors.length,0,'unexpected product/storage errors');
 const initial=memory[0],end=memory.at(-1),delta=end.heapBytes-initial.heapBytes;
 const ascending=memory.slice(1).every((v,i)=>v.heapBytes>memory[i].heapBytes);
 const noise=Math.max(...memory.map(v=>v.heapSpanBytes));
 const trigger=Math.max(256*1024,initial.heapBytes*.10,3*noise);
 const suspected=ascending&&delta>trigger;
 print({phase:'complete',result:suspected?'suspected-retained-heap-growth':'no-retention-signal-in-this-sample',
  cycles,doneTimed,doneQuick,rounds,heartbeats:confirmedHeartbeats,heapDelta:delta,rssDelta:end.rssBytes-initial.rssBytes,
  externalDelta:end.externalBytes-initial.externalBytes,arrayBufferDelta:end.arrayBufferBytes-initial.arrayBufferBytes,
  probeIntraCheckpointNoiseBytes:noise,
  ascending,investigationTriggerBytes:Math.round(trigger),note:'QA-only local sampler, not an absence-of-leaks or release claim.'});
 if(suspected)process.exitCode=1;
}finally{clearTimeout(guard);abort.abort();await app.stop();await Promise.allSettled([...pumps]);}

