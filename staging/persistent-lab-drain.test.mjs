import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {connect,createServer as netServer} from 'node:net';
import {request} from 'node:https';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {makePersistentStagingLab} from './persistent-lab.mjs';
import {digest} from './gate.mjs';

const pass='synthetic-native-drain-code';
const account={username:'Gated_Drain_QA',password:'only-a-test-graceful-drain-927'};
const cookie=r=>r.headers['set-cookie'][0].split(';')[0];
async function fixture(t){
 const directory=await mkdtemp(join(tmpdir(),'snake-stage-drain-owned-'));
 const certs=await mkdtemp(join(tmpdir(),'snake-stage-drain-cert-'));
 t.after(async()=>{await rm(directory,{force:true,recursive:true});await rm(certs,{force:true,recursive:true});});
 await writeFile(join(directory,'.snake-owned-stage-lab'),'snake-owned-stage-lab-v1\n',{mode:0o600});
 const keyPath=join(certs,'key.pem'),certPath=join(certs,'cert.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1',
  '-subj','/CN=Local disposable drain test','-addext','subjectAltName=IP:127.0.0.1',
  '-keyout',keyPath,'-out',certPath],{stdio:'ignore',timeout:6000});
 const [key,cert]=await Promise.all([readFile(keyPath),readFile(certPath)]);
 const reservation=netServer();
 reservation.listen(0,'127.0.0.1');await once(reservation,'listening');
 const port=reservation.address().port;
 await new Promise((ok,no)=>reservation.close(e=>e?no(e):ok()));
 const origin='https://127.0.0.1:'+port;
 return {directory,port,origin,tls:{key,cert},codeHash:digest(pass)};
}

async function start(f,{seconds=.7,countdown=.12}={}){
 const lab=makePersistentStagingLab({directory:f.directory,codeHash:f.codeHash,publicOrigin:f.origin,
  tls:f.tls,roundOptions:{seconds,countdown}});
 lab.listen(f.port,'127.0.0.1');await once(lab,'listening');
 const raw=(path,{body,form,headers={}}={})=>new Promise((resolve,reject)=>{
  const data=body?JSON.stringify(body):form?new URLSearchParams(form).toString():undefined;
  const req=request(f.origin+path,{ca:f.tls.cert,method:data?'POST':'GET',headers:{
   ...(data?{'content-length':Buffer.byteLength(data),'content-type':body?'application/json':'application/x-www-form-urlencoded'}:{}),
    ...headers},signal:AbortSignal.timeout(6000)},resolve);
  req.on('error',reject);req.end(data);
 });
 const call=async(path,options)=>{
  const res=await raw(path,options);
  const bytes=[];
  for await(const data of res)bytes.push(data);
  return {status:res.statusCode,headers:res.headers,body:Buffer.concat(bytes).toString()};
 };
 return {lab,raw,call,gate:async()=>cookie(await call('/access',{form:{code:pass}}))};
}

function follow(res){
 let buffer='',all=[],ended=false,failed,resolveDone;
 const watchers=new Set();
 const done=new Promise(resolve=>{resolveDone=resolve;});
 const wake=()=>{for(const update of watchers)update();};
 function close(error){
  if(ended)return;
  failed=error;ended=true;resolveDone({complete:res.complete,error:failed,all});
  wake();
 }
 res.setEncoding('utf8');
 res.on('data',data=>{
  buffer+=data;
  for(;;){
   const end=buffer.indexOf('\n\n');
   if(end<0)break;
   const packet=buffer.slice(0,end);buffer=buffer.slice(end+2);
   const prefix='event: snapshot\ndata: ';
   if(packet.startsWith(prefix)){all.push(JSON.parse(packet.slice(prefix.length)));wake();}
  }
 });
 res.on('error',close);
 res.on('end',()=>close());
 res.on('close',()=>close(new Error('unclean_sse_close')));
 return {done,phase:name=>new Promise((resolve,reject)=>{
  const timeout=setTimeout(()=>{watchers.delete(update);reject(Error('missing_phase:'+name));},4000);
  function update(){
   const value=all.find(frame=>frame.round?.phase===name);
   if(value||ended){clearTimeout(timeout);watchers.delete(update);}
   if(value)resolve(value);else if(ended)reject(failed??Error('unexpected_eof'));
  }
  watchers.add(update);update();
 })};
}

test('drained native HTTPS streams finish cleanly with identical final and a single durable reward despite a stalled handshake',async t=>{
 const f=await fixture(t),first=await start(f);
 t.after(()=>first.lab.stop());
 const gate=await first.gate();
 const signup=await first.call('/api/account/register',{body:account,headers:{cookie:gate,origin:f.origin}});
 assert.equal(signup.status,201);
 const signed=gate+'; '+cookie(signup);
 const room=await first.call('/room',{body:{mode:'timed',nick:'Owner'},headers:{cookie:signed}});
 assert.equal(room.status,201);
 const a=JSON.parse(room.body);
 const invite=await first.call('/room',{body:{code:a.room,nick:'Guest'},headers:{cookie:gate}});
 assert.equal(invite.status,201);
 const b=JSON.parse(invite.body),base='/room/'+a.room;
 const h=(player,cookie)=>({authorization:'Bearer '+player.token,cookie});
 const ra=await first.raw(base+'/stream',{headers:h(a,signed)}),rb=await first.raw(base+'/stream',{headers:h(b,gate)});
 assert.equal(ra.statusCode,200);assert.equal(rb.statusCode,200);
 const fa=follow(ra),fb=follow(rb);
 assert.equal((await first.call(base+'/start-round',{body:{},headers:h(a,signed)})).status,200);
 await Promise.all([fa.phase('active'),fb.phase('active')]);
 const drained=first.lab.beginDrain({timeoutMs:4000});
 assert.equal((await first.call('/room',{body:{mode:'timed'},headers:{cookie:signed}})).status,503);
 // Hold a separate TCP socket without TLS ClientHello. It must not be able
 // to delay the clean exit until the native handshake timeout elapses.
 const stalled=connect(f.port,'127.0.0.1');
 stalled.on('error',()=>{});
 t.after(()=>stalled.destroy());
 await once(stalled,'connect');
 const stalledClosed=new Promise(resolve=>stalled.once('close',resolve));
 assert.equal((await drained).status,'drained');
 const at=performance.now();
 const stopping=first.lab.stop({flushFinals:true});
 assert.equal(first.lab.stop(),stopping,'concurrent close cannot dispose accounts early');
 await stopping;
 const stopMs=performance.now()-at;
 assert.ok(stopMs<1800,'never wait for native TLS handshake timeout');
 await stalledClosed;
 const [sa,sb]=await Promise.all([fa.done,fb.done]);
 assert.equal(sa.error,undefined);assert.equal(sb.error,undefined);
 assert.ok(sa.complete&&sb.complete,'clean full HTTP message on both SSE subscriptions');
 const collect=end=>end.all.find(s=>s.round?.phase==='finished')?.round;
 assert.ok(collect(sa));assert.deepEqual(collect(sa),collect(sb));
 assert.equal(collect(sa).ranking.length,2);

 const restarted=await start(f);
 t.after(()=>restarted.lab.stop());
 const newGate=await restarted.gate();
 const login=await restarted.call('/api/account/login',{body:account,headers:{cookie:newGate,origin:f.origin}});
 assert.equal(login.status,200);
 const fresh=newGate+'; '+cookie(login);
 for(let i=0;i<2;i++){
  const profile=JSON.parse((await restarted.call('/api/account/me',{headers:{cookie:fresh}})).body);
  assert.equal(profile.balance,110);assert.equal(profile.recentMatches.length,1);assert.equal(profile.recentMatches[0].coins,10);
 }
 await restarted.lab.stop();
});

test('native immediate stop during active match is not reclassified or flushed as a final',async t=>{
 const f=await fixture(t),first=await start(f,{seconds:2,countdown:.15});
 t.after(()=>first.lab.stop());
 const gate=await first.gate();
 const room=await first.call('/room',{body:{mode:'timed',nick:'Guest'},headers:{cookie:gate}});
 assert.equal(room.status,201);
 const guest=JSON.parse(room.body),path='/room/'+guest.room;
 const headers={authorization:'Bearer '+guest.token,cookie:gate};
 const feed=follow(await first.raw(path+'/stream',{headers}));
 assert.equal((await first.call(path+'/start-round',{body:{},headers})).status,200);
 await feed.phase('active');
 const pending=first.lab.beginDrain({timeoutMs:4000});
 await first.lab.stop({flushFinals:true});
 assert.equal((await pending).status,'stopped');
 const outcome=await feed.done;
 assert.equal(outcome.complete,false);
 assert.equal(outcome.all.some(s=>s.round?.phase==='finished'),false);
});
