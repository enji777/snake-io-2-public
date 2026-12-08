import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {createServer as netServer} from 'node:net';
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

async function start(f,{seconds=.7,countdown=.12,ops=true}={}){
 const lab=makePersistentStagingLab({directory:f.directory,codeHash:f.codeHash,publicOrigin:f.origin,
  tls:f.tls,roundOptions:{seconds,countdown},...(ops?{operatorCodeHash:digest('local-fixture-operator-code-51')}:{})});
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

test('separate code protects an owned TLS panel showing active games, waiting/repeated rewards, and normal settlement',async t=>{
 const f=await fixture(t);
 assert.throws(()=>makePersistentStagingLab({...f,publicOrigin:f.origin,tls:undefined,operatorCodeHash:digest('other')}),{message:'owned_ops_configuration'});
 assert.throws(()=>makePersistentStagingLab({...f,publicOrigin:f.origin,operatorCodeHash:f.codeHash}),{message:'owned_ops_configuration'});
 const first=await start(f,{ops:false});t.after(()=>first.lab.stop());
 const firstGate=await first.gate();
 assert.equal((await first.call('/ops',{headers:{cookie:firstGate}})).status,404);
 await first.lab.stop();
 const live=await start(f,{seconds:1.75});t.after(()=>live.lab.stop());
 const code='local-fixture-operator-code-51', gate=await live.gate();
 const game={cookie:gate,origin:f.origin};
 assert.equal((await live.call('/api/ops/status')).status,401);
 assert.equal(JSON.parse((await live.call('/api/ops/status',{headers:game})).body).error,'operator_access_required');
 const challenge=await live.call('/ops',{headers:game});
 assert.match(challenge.body,/Код оператора/);
 assert.equal(challenge.headers['referrer-policy'],'same-origin');
 const rejected=await live.call('/ops/access',{form:{code:'wrong'},headers:game});
 assert.equal(rejected.status,401);
 assert.equal(rejected.headers['referrer-policy'],'same-origin');
 assert.equal((await live.call('/ops/access',{form:{code},headers:{...game,origin:'https://remote.invalid'}})).status,404);
 const sign=await live.call('/ops/access',{form:{code},headers:game});
 assert.equal(sign.status,303);assert.match(sign.headers['set-cookie'][0],/HttpOnly; Secure; SameSite=Strict/);
 assert.equal(sign.headers['referrer-policy'],'no-referrer');
 const auth={...game,cookie:gate+'; '+cookie(sign)};
 assert.equal((await live.call('/api/ops/status',{headers:{cookie:cookie(sign)}})).status,401);
 assert.equal((await live.call('/api/ops/status',{headers:{...auth,via:'1.1 fixture'}})).status,404);
 assert.equal((await live.call('/api/ops/status?extra=1',{headers:auth})).status,404);
 assert.equal((await live.call('/api/ops/status',{body:{},headers:auth})).status,404);
 const db=new DatabaseSync(join(f.directory,'snake-stage-lab.sqlite'));
 t.after(()=>db.close());
 db.prepare('INSERT INTO match_outbox(id,payload,recorded_at,retry_at,attempts) VALUES (?,?,?,?,?)')
   .run('fixture-pending','private-test-value',Date.now(),Date.now()+60000,0);
 db.prepare('INSERT INTO match_outbox(id,payload,recorded_at,retry_at,attempts) VALUES (?,?,?,?,?)')
   .run('fixture-needs-review','private-test-value',Date.now(),Date.now()+60000,3);
 const signup=await live.call('/api/account/register',{body:account,headers:game});
 assert.equal(signup.status,201);
 const signed=gate+'; '+cookie(signup);
 const room=await live.call('/room',{body:{mode:'timed',nick:'Owner'},headers:{cookie:signed}});
 assert.equal(room.status,201);const a=JSON.parse(room.body),base='/room/'+a.room;
 const guest=await live.call('/room',{body:{code:a.room,nick:'Guest'},headers:{cookie:gate}});
 assert.equal(guest.status,201);const b=JSON.parse(guest.body);
 const authRoom=(p,c)=>({authorization:'Bearer '+p.token,cookie:c,origin:f.origin});
 const ar=await live.raw(base+'/stream',{headers:authRoom(a,signed)}),br=await live.raw(base+'/stream',{headers:authRoom(b,gate)});
 t.after(()=>{ar.destroy();br.destroy();});
 const fa=follow(ar),fb=follow(br);
 assert.equal((await live.call(base+'/start-round',{body:{},headers:authRoom(a,signed)})).status,200);
 await Promise.all([fa.phase('active'),fb.phase('active')]);
 const state=await live.call('/api/ops/status',{headers:auth});
 assert.equal(state.status,200);assert.equal(state.headers['cache-control'],'no-store');
 assert.equal(state.headers['referrer-policy'],'no-referrer');
 assert.equal(JSON.parse(state.body).rooms.active,1);
 assert.deepEqual(JSON.parse(state.body).queue,{queued:1,needsReview:1,settled:0});
 assert.doesNotMatch(state.body,/fixture-pending|private-test-value|Owner|Guest/);
 const html=await live.call('/ops',{headers:auth});
 assert.equal(html.headers['referrer-policy'],'no-referrer');
 assert.match(html.body,/<dd id="ops-active">1<\/dd>/);
 assert.doesNotMatch(html.body,/<form|wallet|private-test-value/);
 const [x,y]=await Promise.all([fa.phase('finished'),fb.phase('finished')]);
 assert.deepEqual(x.round,y.round);
 let after;
 for(let i=0;i<5;i++){
  after=JSON.parse((await live.call('/api/ops/status',{headers:auth})).body);
  if(after.queue?.settled===1)break;
  await delay(350);
 }
 assert.equal(after.rooms.active,0);assert.deepEqual(after.queue,{queued:1,needsReview:1,settled:1});
 const player=JSON.parse((await live.call('/api/account/me',{headers:{cookie:signed}})).body);
 assert.equal(player.balance,110);assert.equal(player.recentMatches.length,1);assert.equal(player.recentMatches[0].coins,10);
 assert.deepEqual(db.prepare('SELECT attempts FROM match_outbox ORDER BY attempts').all().map(row=>row.attempts),[0,3]);
 await live.lab.stop();
});
