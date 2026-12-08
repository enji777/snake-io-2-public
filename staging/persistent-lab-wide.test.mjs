import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {request} from 'node:http';
import {Readable} from 'node:stream';
import {makeUnifiedServer} from '../server.mjs';
import {makePersistentStagingLab} from './persistent-lab.mjs';
import {digest} from './gate.mjs';

const publicOrigin='https://127.0.0.1:39155',host=new URL(publicOrigin).host;
const entryCode='durable-lab-synthetic-wide-code';
const wide={'x-snake-wide-training':'1'};
const practice={mode:'training',practice:'wide'};
const cookie=r=>r.headers.getSetCookie()[0].split(';')[0];

async function scratch(t){
 const directory=await mkdtemp(join(tmpdir(),'snake-persistent-wide-lab-'));
 t.after(()=>rm(directory,{force:true,recursive:true}));
 await writeFile(join(directory,'.snake-owned-stage-lab'),'snake-owned-stage-lab-v1\n',{mode:0o600});
 return directory;
}
async function boot(t,server){
 const start=once(server,'listening');
 server.listen(0,'127.0.0.1');await start;
 t.after(()=>server.stop());
 const origin='http://127.0.0.1:'+server.address().port;
 const call=(path,{body,form,auth,headers={},signal}={})=>new Promise((resolve,reject)=>{
  const payload=body?JSON.stringify(body):form?new URLSearchParams(form).toString():undefined;
  const req=request(origin+path,{
   method:payload?'POST':'GET',
   signal:signal?AbortSignal.any([signal,AbortSignal.timeout(6000)]):AbortSignal.timeout(6000),
   headers:{host,...(payload?{'content-length':Buffer.byteLength(payload),
    'content-type':body?'application/json':'application/x-www-form-urlencoded'}:{}),
    ...(auth?{cookie:auth}:{}),...headers}
  },res=>{
   const outgoing=new Headers();
   for(let i=0;i<res.rawHeaders.length;i+=2)outgoing.append(res.rawHeaders[i],res.rawHeaders[i+1]);
   resolve(new Response(Readable.toWeb(res),{status:res.statusCode,headers:outgoing}));
  });
  req.on('error',reject);req.end(payload);
 });
 return {call,gate:()=>call('/access',{form:{code:entryCode}}),stop:()=>server.stop()};
}

async function finished(stream){
 const read=stream.body.getReader(),decode=new TextDecoder();
 let pending='';
 try{
  for(;;){
   const end=pending.indexOf('\n\n');
   if(end<0){
    const chunk=await read.read();assert.equal(chunk.done,false);pending+=decode.decode(chunk.value,{stream:true});
    continue;
   }
   const packet=pending.slice(0,end);pending=pending.slice(end+2);
   const prefix='event: snapshot\ndata: ';
   if(!packet.startsWith(prefix))continue;
   const value=JSON.parse(packet.slice(prefix.length));
   if(value.round?.phase==='finished')return value;
  }
 }finally{read.releaseLock();}
}

test('wide promotion is absent in default durable lab and generic SQL flags alone do not grant it',async t=>{
 const directory=await scratch(t);
 const lab=await boot(t,makePersistentStagingLab({directory,codeHash:digest(entryCode),publicOrigin}));
 const gate=await lab.gate();assert.equal(gate.status,303);
 const auth=cookie(gate);
 assert.doesNotMatch(await (await lab.call('/',{auth})).text(),/id="wide-training"/);
 assert.equal((await lab.call('/room',{auth,body:practice,headers:wide})).status,400);
 await lab.stop();
 const generic=await boot(t,makeUnifiedServer({
  dbPath:join(directory,'snake-stage-lab.sqlite'),publicOrigin,secureCookies:true,
  requestGate:()=>false,stagedWideTrainingRequest:()=>true,privateWideTraining:true,wideTraining:true,
  temporaryAccounts:false
 }));
 assert.doesNotMatch(await (await generic.call('/')).text(),/id="wide-training"/);
 assert.equal((await generic.call('/room',{body:practice,headers:wide})).status,400);
 await generic.stop();
});

test('exact opt-in persistent factory admits gated wide training; the signed run never changes durable rewards',async t=>{
 const directory=await scratch(t);
 const lab=await boot(t,makePersistentStagingLab({directory,codeHash:digest(entryCode),publicOrigin,
   wideTraining:true,roundOptions:{seconds:.58,countdown:.16}}));
 assert.match(await (await lab.call('/')).text(),/Код доступа/);
 assert.equal((await lab.call('/room',{body:practice,headers:wide})).status,401);
 const admission=await lab.gate();assert.equal(admission.status,303);
 assert.match(admission.headers.get('set-cookie'),/SameSite=Strict; Secure/);
 const auth=cookie(admission);
 const page=await lab.call('/',{auth});
 assert.equal((await page.text()).includes('id="wide-training"'),true);
 assert.doesNotMatch(await (await lab.call('/',{auth,headers:{host:'127.0.0.1:39156'}})).text(),/id="wide-training"/);
 assert.equal((await lab.call('/room',{auth,body:practice,headers:{...wide,origin:'https://remote.invalid'}})).status,400);
 assert.equal((await lab.call('/room',{auth,body:practice})).status,400);
 assert.equal((await lab.call('/room',{auth,body:{mode:'timed',practice:'wide'},headers:wide})).status,400);
 const ordinary=await lab.call('/room',{auth,body:{mode:'timed'}});
 assert.equal(ordinary.status,201);
 const regular=await ordinary.json();
 assert.equal(regular.mode,'timed');assert.equal(regular.training,false);assert.equal(regular.wideTraining,undefined);

 const signup=await lab.call('/api/account/register',{auth,body:{username:'Wide_Durable_QA',password:'only-a-test-wide-fixture'},headers:{origin:publicOrigin}});
 assert.equal(signup.status,201);
 const gateAndAccount=auth+'; '+cookie(signup);
 assert.equal((await lab.call('/room',{auth:cookie(signup),body:practice,headers:wide})).status,401);
 const joined=await lab.call('/room',{auth:gateAndAccount,body:practice,headers:wide});
 assert.equal(joined.status,201);
 const room=await joined.json();
 assert.equal(room.training,true);assert.equal(room.wideTraining,true);
 const controller=new AbortController();
 try{
  const path='/room/'+room.room,headers={...wide,authorization:'Bearer '+room.token};
  assert.equal((await lab.call(path+'/stream',{headers})).status,401);
  const channel=await lab.call(path+'/stream',{auth:gateAndAccount,headers,signal:controller.signal});
  assert.equal(channel.status,200);
  assert.equal((await lab.call(path+'/start-round',{auth:gateAndAccount,body:{},headers})).status,200);
  const view=await finished(channel);
  assert.deepEqual(view.world,{width:1536,height:1056});assert.equal(view.round.training,true);
  assert.equal(view.players.filter(x=>x.bot).length,2);
  const profile=await (await lab.call('/api/account/me',{auth:gateAndAccount})).json();
  assert.equal(profile.balance,100);assert.deepEqual(profile.recentMatches,[]);
 }finally{controller.abort();}
 await lab.stop();
 const db=new DatabaseSync(join(directory,'snake-stage-lab.sqlite'),{readOnly:true});
 try {
  for(const name of ['match_finals','match_outbox','match_lifecycle_v1']){
   assert.equal(db.prepare('SELECT count(*) AS n FROM '+name).get().n,0);
  }
  assert.equal(db.prepare("SELECT count(*) AS n FROM ledger WHERE action_key LIKE 'match:%'").get().n,0);
 }finally{db.close();}
});
