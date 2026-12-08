import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readdir,readFile,rm,writeFile} from 'node:fs/promises';
import {createServer as netServer} from 'node:net';
import {Server as HttpServer,request as httpRequest} from 'node:http';
import {request as httpsRequest,Server as HttpsServer} from 'node:https';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {makeUnifiedServer} from '../server.mjs';
import {makeServer} from '../online/server.mjs';
import {makePersistentStagingLab} from './persistent-lab.mjs';
import {digest} from './gate.mjs';

const marker='.snake-owned-stage-lab',entry='synthetic-native-tls-stage-pass';
const config=(directory,publicOrigin)=>({directory,codeHash:digest(entry),publicOrigin});
async function scratch(t){
 const directory=await mkdtemp(join(tmpdir(),'snake-native-stage-tls-'));
 t.after(()=>rm(directory,{force:true,recursive:true}));
 await writeFile(join(directory,marker),'snake-owned-stage-lab-v1\n',{mode:0o600});
 return directory;
}
async function material(t,san='IP:127.0.0.1'){
 const files=await mkdtemp(join(tmpdir(),'snake-native-cert-tls-'));
 t.after(()=>rm(files,{force:true,recursive:true}));
 const key=join(files,'key.pem'),cert=join(files,'cert.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1',
  '-subj','/CN=Local disposable stage test','-addext','subjectAltName='+san,
  '-keyout',key,'-out',cert],{stdio:'ignore',timeout:6000});
 return {key:await readFile(key),cert:await readFile(cert)};
}
async function freePort(){
 const s=netServer();
 s.listen(0,'127.0.0.1');await once(s,'listening');
 const port=s.address().port;
 await new Promise((ok,no)=>s.close(e=>e?no(e):ok()));
 return port;
}
const call=(protocol,url,{headers={},form,body,ca}={})=>new Promise((resolve,reject)=>{
 const payload=body?JSON.stringify(body):form?new URLSearchParams(form).toString():undefined;
 const req=protocol(url,{ca,method:payload?'POST':'GET',headers:{
  ...(payload?{'content-length':Buffer.byteLength(payload),'content-type':body?'application/json':'application/x-www-form-urlencoded'}:{}),
  ...headers},signal:AbortSignal.timeout(6000)},res=>{
   const chunks=[];
   const negotiated=res.socket.getProtocol?.();
   res.on('data',x=>chunks.push(x));
   res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,negotiated,body:Buffer.concat(chunks).toString('utf8')}));
   res.on('error',reject);
  });
 req.on('error',reject);req.end(payload);
});
const cookie=r=>r.headers['set-cookie'][0].split(';')[0];

test('native private lab validates an exact loopback certificate and key pair before touching the database',async t=>{
 const directory=await scratch(t);
 const fixed=config(directory,'https://127.0.0.1:39155');
 const good=await material(t),other=await material(t,'DNS:localhost');
 const invalid=[null,{}, {key:'invalid',cert:'invalid'},other,{key:other.key,cert:good.cert}];
 for(const tls of invalid){
  assert.throws(()=>makePersistentStagingLab({...fixed,tls}),{message:'owned_stage_lab_tls_material_invalid'});
  assert.deepEqual(await readdir(directory),[marker]);
 }
});

test('native lab listens on one authenticated TLS port, keeps wide training protected, and serves no plaintext',async t=>{
 const directory=await scratch(t);
 const port=await freePort();
 const origin='https://127.0.0.1:'+port,plain='http://127.0.0.1:'+port;
 const tls=await material(t);
 const lab=makePersistentStagingLab({...config(directory,origin),tls,wideTraining:true});
 t.after(()=>lab.stop());
 assert.ok(lab instanceof HttpsServer);
 assert.throws(()=>lab.listen(port,'0.0.0.0'),{message:'owned_stage_lab_loopback_bind_required'});
 assert.throws(()=>lab.listen(0,'127.0.0.1'),{message:'owned_stage_lab_tls_port_required'});
 assert.equal(lab.listening,false);
 lab.listen(port,'127.0.0.1');await once(lab,'listening');
 assert.deepEqual(lab.address(),{address:'127.0.0.1',family:'IPv4',port});
 const https=(path,options={})=>call(httpsRequest,origin+path,{ca:tls.cert,...options});
 await assert.rejects(call(httpRequest,plain+'/health'));
 const health=await https('/health');assert.equal(health.status,200);
 assert.ok(['TLSv1.2','TLSv1.3'].includes(health.negotiated));
 assert.deepEqual(JSON.parse(health.body),{ok:true});
 const requestBody={mode:'training',practice:'wide'};
 const wide={'x-snake-wide-training':'1',origin};
 assert.equal((await https('/room',{headers:wide,body:requestBody})).status,401);
 const entryGate=await https('/access',{form:{code:entry}});
 assert.equal(entryGate.status,303);
 assert.match(entryGate.headers['set-cookie'][0],/HttpOnly; SameSite=Strict; Secure/);
 const auth=cookie(entryGate);
 const index=await https('/',{headers:{cookie:auth}});
 assert.match(index.body,/id="wide-training"/);
 const room=await https('/room',{headers:{...wide,cookie:auth},body:requestBody});
 assert.equal(room.status,201);
 assert.equal(JSON.parse(room.body).wideTraining,true);
 await lab.stop();
 assert.equal(lab.listening,false);
});

test('generic and relay factories remain HTTP even when supplied ordinary TLS-looking config',async t=>{
 const directory=await scratch(t),tls=await material(t);
 const ordinary=[
  makeUnifiedServer({dbPath:':memory:',tls,publicOrigin:'https://127.0.0.1:39155'}),
  makeServer({tls},Object.freeze({tls})),
  makePersistentStagingLab(config(directory,'https://127.0.0.1:39155'))
 ];
 for(const app of ordinary){
  t.after(()=>app.stop());
  assert.ok(app instanceof HttpServer);
  assert.ok(!(app instanceof HttpsServer));
  app.listen(0,'127.0.0.1');await once(app,'listening');
  const health=await call(httpRequest,'http://127.0.0.1:'+app.address().port+'/health');
  assert.equal(health.status,200);assert.equal(health.negotiated,undefined);
  await app.stop();
 }
});
