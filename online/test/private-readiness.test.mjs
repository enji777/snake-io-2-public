import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {request} from 'node:http';
import {makeServer,readOwnedRoundDiagnostics} from '../server.mjs';
import {makeUnifiedServer} from '../../server.mjs';
import {createAccounts} from '../../accounts/accounts.mjs';

async function bind(t,server){
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>server.stop());
 const {port}=server.address(),base='http://127.0.0.1:'+port;
 const call=(path,{method,headers,body}={})=>new Promise((resolve,reject)=>{
  const req=request({host:'127.0.0.1',port,path,method,agent:false,signal:AbortSignal.timeout(3500),
   headers:{...(body===undefined?{}:{'content-type':'application/json'}),...headers}},res=>{
    const parts=[];
    res.on('data',part=>parts.push(part));res.once('error',reject);
    res.once('end',()=>resolve({status:res.statusCode,headers:res.headers,text:Buffer.concat(parts).toString('utf8')}));
   });
  req.once('error',reject);
  req.end(body===undefined?undefined:JSON.stringify(body));
 });
 const post=(path,body={},headers={})=>call(path,{method:'POST',body,headers});
 const op=(p,name,body)=>post('/room/'+p.room+'/'+name,body,{Authorization:'Bearer '+p.token});
 async function watch(p){
  const ctrl=new AbortController();t.after(()=>ctrl.abort());
  const res=await fetch(base+'/room/'+p.room+'/stream',{
   headers:{Authorization:'Bearer '+p.token},signal:AbortSignal.any([ctrl.signal,AbortSignal.timeout(6500)])});
  assert.equal(res.status,200);
  const reader=res.body.getReader(),text=new TextDecoder();
  let q='';
  return async want=>{
   for(;;){
    const i=q.indexOf('\n\n');
    if(i<0){const {value,done}=await reader.read();assert.equal(done,false);q+=text.decode(value,{stream:true});continue;}
    const event=q.slice(0,i);q=q.slice(i+2);
    if(event.startsWith('event: heartbeat')){
     assert.equal((await op(p,'heartbeat',JSON.parse(event.split('\ndata: ')[1]))).status,200);continue;
    }
    if(!event.startsWith('event: snapshot'))continue;
    const packet=JSON.parse(event.split('\ndata: ')[1]);
    if(packet.round?.phase===want)return packet;
   }
  };
 }
 return {server,base,port,call,post,op,watch};
}
function bytes(res,status,text){
 assert.equal(res.status,status);
 assert.equal(res.text,text);
}
const notFound=r=>bytes(r,404,'{"error":"not_found"}');
const noPending={active:0,preparing:0,settling:0,unconfirmedStarts:0};

test('private readiness is not a default, string, gated, temporary-account or operator route',async t=>{
 let called=0;
 const probe=()=>{called++;return true;};
 const h=await bind(t,makeServer({privateReadiness:'true',readinessAuthorityAvailable:probe}));
 const u=await bind(t,makeUnifiedServer({dbPath:':memory:',readinessAuthorityAvailable:probe}));
 const s=await bind(t,makeUnifiedServer({
  dbPath:':memory:',temporaryAccounts:true,privateReadiness:true,readinessAuthorityAvailable:probe
 }));
 const g=await bind(t,makeUnifiedServer({
  dbPath:':memory:',requestGate:()=>false,privateReadiness:true,readinessAuthorityAvailable:probe
 }));
 for(const f of [h,u,s,g]){
  notFound(await f.call('/ready'));
  bytes(await f.call('/health'),200,'{"ok":true}');
  notFound(await f.call('/_ops/status',{headers:{Cookie:'snake_session=unused'}}));
 }
 assert.equal(called,0);
});

test('opt-in readiness needs an exact local GET, bound Host and unforwarded same-origin request',async t=>{
 let called=0;
 const {call,port,base}=await bind(t,makeServer({
  privateReadiness:true,readinessAuthorityAvailable:()=>{called++;return true;}
 }));
 const ready=await call('/ready',{headers:{Origin:base,'Sec-Fetch-Site':'same-origin'}});
 bytes(ready,200,'{"ready":true}');
 assert.equal(ready.headers['cache-control'],'no-store');
 assert.equal(ready.headers['x-content-type-options'],'nosniff');
 assert.equal(ready.headers['access-control-allow-origin'],undefined);
 for(const headers of [
  {Host:'fixture.invalid:'+port},{Host:'127.0.0.1:'+(port===1?2:1)},
  {Origin:'https://fixture.invalid'},{'Sec-Fetch-Site':'cross-site'},
  {'Sec-Fetch-Site':'same-site'},{Forwarded:'for=127.0.0.1'},
  {'X-Forwarded-Host':'127.0.0.1:'+port},{'X-Real-IP':'127.0.0.1'},{Via:'1.1 fixture'}
 ])notFound(await call('/ready',{headers}));
 notFound(await call('/ready?x=1'));
 notFound(await call('http://127.0.0.1:'+port+'/ready'));
 assert.equal((await call('/ready',{method:'HEAD'})).status,404);
 notFound(await call('/ready',{method:'POST'}));
 assert.equal(called,1);
});

test('explicit local owner indication fails closed and never changes liveness',async t=>{
 const internal=new Error('sensitive fixture diagnostic');
 let probe=()=>true;
 const {call}=await bind(t,makeServer({
  privateReadiness:true,readinessAuthorityAvailable:()=>probe()
 }));
 bytes(await call('/ready'),200,'{"ready":true}');
 for(const unavailable of [()=>false,()=>undefined,()=>1,()=>{throw internal;},
  ()=>Promise.resolve(true),()=>Promise.reject(internal)]){
  probe=unavailable;
  bytes(await call('/ready'),503,'{"ready":false}');
  bytes(await call('/health'),200,'{"ok":true}');
 }
});

test('unified private readiness closes on drain while active round still delivers its final',async t=>{
 const {call,post,op,watch,server}=await bind(t,makeUnifiedServer({
  dbPath:':memory:',privateReadiness:true,roundOptions:{seconds:1.55,countdown:.12}
 }));
 bytes(await call('/health'),200,'{"ok":true}');
 bytes(await call('/ready'),200,'{"ready":true}');
 const registration=await post('/api/account/register',{username:'localprobe',password:'fixture-readiness-password'});
 assert.equal(registration.status,201);
 const Cookie=registration.headers['set-cookie'][0].split(';',1)[0];
 bytes(await call('/ready',{headers:{Cookie}}),200,'{"ready":true}');
 notFound(await call('/_ops/status',{headers:{Cookie}}));
 const ra=await post('/room',{mode:'timed',nick:'Ready A'});
 assert.equal(ra.status,201);
 const a=JSON.parse(ra.text);
 const rb=await post('/room',{code:a.room,nick:'Ready B'});
 assert.equal(rb.status,201);
 const b=JSON.parse(rb.text);
 const pa=await watch(a),pb=await watch(b);
 await Promise.all([pa('waiting'),pb('waiting')]);
 assert.equal((await op(a,'start-round')).status,200);
 await Promise.all([pa('active'),pb('active')]);

 let completed=false;
 const draining=server.beginDrain({timeoutMs:4400});
 void draining.then(()=>{completed=true;});
 assert.equal(completed,false);
 const [health,ready,admission,rematch]=await Promise.all([
  call('/health'),call('/ready',{headers:{Cookie}}),post('/room',{mode:'timed'}),op(a,'start-round')
 ]);
 bytes(health,200,'{"ok":true}');
 bytes(ready,503,'{"ready":false}');
 bytes(admission,503,'{"error":"server_draining"}');
 bytes(rematch,503,'{"error":"server_draining"}');
 assert.equal(completed,false,'probe completed while this drain was still waiting for the active final');
 const [fa,fb,result]=await Promise.all([pa('finished'),pb('finished'),draining]);
 assert.equal(fa.round.ranking.length,2);
 assert.deepEqual(fa.round.ranking,fb.round.ranking);
 assert.deepEqual(result,{status:'drained',...noPending});
 bytes(await call('/ready'),503,'{"ready":false}');
 bytes(await call('/health'),200,'{"ok":true}');
});

test('owned round diagnostics only describe an explicitly opted-in local process and are not an HTTP resource',async t=>{
 for(const options of [{},{privateRoundDiagnostics:'true'},
  {privateRoundDiagnostics:true,requestGate:()=>false},
  {privateRoundDiagnostics:true,temporaryAccounts:true},
  {privateRoundDiagnostics:true,secureCookies:true},
  {privateRoundDiagnostics:true,accounts:createAccounts({dbPath:':memory:'})}
 ]){
  const server=makeUnifiedServer({dbPath:':memory:',...options});
  assert.equal(readOwnedRoundDiagnostics(server),null);
  const x=await bind(t,server);
  assert.equal(readOwnedRoundDiagnostics(server),null);
  bytes(await x.call('/health'),200,'{"ok":true}');
  notFound(await x.call('/ready'));
  notFound(await x.call('/_ops/status'));
 }
});

test('read-only owned round diagnostics show serving and drain without changing the same guest final',async t=>{
 let authorityChecks=0;
 const server=makeUnifiedServer({dbPath:':memory:',privateRoundDiagnostics:true,
  readinessAuthorityAvailable:()=>{authorityChecks++;return false;},roundOptions:{seconds:1.55,countdown:.12}});
 assert.equal(readOwnedRoundDiagnostics(server),null);
 const {call,post,op,watch}=await bind(t,server);
 const read=()=>readOwnedRoundDiagnostics(server);
 const before=read();
 assert.deepEqual(before,{phase:'serving',acceptingAdmissions:true,...noPending});
 assert.ok(Object.isFrozen(before));
 assert.notEqual(before,read());
 for(let i=0;i<5;i++)assert.deepEqual(read(),before);
 const ra=await post('/room',{mode:'timed',nick:'Diagnostic A'});
 assert.equal(ra.status,201);const a=JSON.parse(ra.text);
 const rb=await post('/room',{code:a.room,nick:'Diagnostic B'});
 assert.equal(rb.status,201);const b=JSON.parse(rb.text);
 const wa=await watch(a),wb=await watch(b);
 await Promise.all([wa('waiting'),wb('waiting')]);
 assert.deepEqual(read(),before);
 assert.equal((await op(a,'start-round')).status,200);
 await Promise.all([wa('active'),wb('active')]);
 assert.deepEqual(read(),{...before,active:1});
 const draining=server.beginDrain({timeoutMs:4400});
 assert.deepEqual(read(),{...before,phase:'draining',acceptingAdmissions:false,active:1});
 bytes(await call('/health'),200,'{"ok":true}');
 notFound(await call('/ready'));
 notFound(await call('/_ops/status'));
 bytes(await post('/room',{mode:'timed'}),503,'{"error":"server_draining"}');
 const [fa,fb,closed]=await Promise.all([wa('finished'),wb('finished'),draining]);
 assert.deepEqual(fa.round.ranking,fb.round.ranking);
 assert.equal(fa.round.ranking.length,2);
 assert.deepEqual(closed,{status:'drained',...noPending});
 assert.deepEqual(read(),{...before,phase:'draining',acceptingAdmissions:false});
 assert.equal(authorityChecks,0);
 await server.stop();
 assert.equal(read(),null);
});
