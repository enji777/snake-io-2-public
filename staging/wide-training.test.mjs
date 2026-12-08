import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAccounts} from '../accounts/accounts.mjs';
import {makeUnifiedServer} from '../server.mjs';
import {readOwnedRoundDiagnostics} from '../online/server.mjs';
import {digest,makeStaging} from './render.mjs';

const code='owned-stage-demo-code';
const wide={'X-Snake-Wide-Training':'1'};
const training={mode:'training',practice:'wide'};
const cookiePair=res=>res.headers.getSetCookie()[0].split(';')[0];

async function boot(t,app){
 const listening=once(app,'listening');
 app.listen(0,'127.0.0.1');await listening;
 t.after(()=>app.stop());
 const origin='http://127.0.0.1:'+app.address().port;
 const call=(path,{cookie,body,headers={},signal}={})=>fetch(origin+path,{
  method:body===undefined?'GET':'POST',
  body:body===undefined?undefined:JSON.stringify(body),
  headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),...(cookie?{cookie}:{}),...headers},
  signal:signal===undefined?AbortSignal.timeout(6500):AbortSignal.any([signal,AbortSignal.timeout(6500)])
 });
 const auth=()=>fetch(origin+'/access',{
  method:'POST',body:new URLSearchParams({code}),redirect:'manual',signal:AbortSignal.timeout(6500)
 });
 return {app,origin,call,auth};
}

async function nextSnapshot(stream,predicate){
 let buffer='';
 const rd=stream.body.getReader(),dec=new TextDecoder();
 try{
  for(;;){
   const end=buffer.indexOf('\n\n');
   if(end<0){
    const item=await rd.read();assert.equal(item.done,false,'stream stays alive until expected snapshot');
    buffer+=dec.decode(item.value,{stream:true});
    continue;
   }
   const event=buffer.slice(0,end);buffer=buffer.slice(end+2);
   const prefix='event: snapshot\ndata: ';
   if(!event.startsWith(prefix))continue;
   const state=JSON.parse(event.slice(prefix.length));
   if(predicate(state))return state;
  }
 }finally{rd.releaseLock();}
}

test('default staging is unchanged even for an authenticated visitor',async t=>{
 const stage=await boot(t,makeStaging({codeHash:digest(code)}));
 const access=await stage.auth();
 assert.equal(access.status,303);
 assert.match(access.headers.get('set-cookie'),/HttpOnly; SameSite=Strict; Secure/);
 const cookie=cookiePair(access);
 assert.doesNotMatch(await (await stage.call('/',{cookie})).text(),/id="wide-training"/);
 assert.equal((await stage.call('/room',{body:training,cookie,headers:wide})).status,400);
 assert.equal((await stage.call('/health')).status,200);
});

test('opt-in marks only passing stage-gate requests; conduct solo training without settling an account',async t=>{
 let now=Date.now();
 const stage=await boot(t,makeStaging({codeHash:digest(code),secure:false,wideTraining:true,now:()=>now,
  roundOptions:{seconds:.58,countdown:.16}}));
 assert.equal((await stage.call('/health',{headers:wide})).status,200);
 assert.match(await (await stage.call('/',{headers:wide})).text(),/Код доступа/);
 assert.equal((await stage.call('/room',{body:training,headers:wide})).status,401);
 const access=await stage.auth();assert.equal(access.status,303);
 const gate=cookiePair(access);
 for(const path of ['/','/online','/online/']){
  const res=await stage.call(path,{cookie:gate});
  assert.equal(res.headers.get('x-robots-tag'),'noindex, nofollow');
  assert.equal(res.headers.get('cache-control'),'no-store');
  const page=await res.text();
  assert.match(page,/id="wide-training"/);
  assert.match(page,/Закрытый тест · без наград/);
 }
 assert.equal((await stage.call('/ready',{cookie:gate,headers:wide})).status,404);
 assert.equal(readOwnedRoundDiagnostics(stage.app),null);
 assert.equal((await stage.call('/room',{body:training,cookie:gate})).status,400);
 for(const mode of ['timed','sandbox','quick']){
  assert.equal((await stage.call('/room',{body:{mode,practice:'wide'},headers:wide,cookie:gate})).status,400);
 }
 const regular=await stage.call('/room',{body:{mode:'timed'},cookie:gate});
 assert.equal(regular.status,201);assert.equal((await regular.json()).wideTraining,undefined);
 const register=await stage.call('/api/account/register',{cookie:gate,
  body:{username:'StagedWidePilot',password:'only-a-test-wide-password'}});
 assert.equal(register.status,201);
 const account=cookiePair(register),all=gate+'; '+account;
 assert.equal((await stage.call('/room',{body:training,headers:wide,cookie:account})).status,401);
 const admission=await stage.call('/room',{body:training,headers:wide,cookie:all});
 assert.equal(admission.status,201);
 const originalCookie=cookiePair(admission);
 const seat=await admission.json();
 assert.equal(seat.wideTraining,true);
 assert.equal(seat.training,true);
 assert.equal(seat.quick,undefined);
 assert.equal((await stage.call('/room',{body:{code:seat.room},headers:wide,cookie:gate})).status,404);
 const base='/room/'+seat.room;
 const controller=new AbortController();t.after(()=>controller.abort());
 const token=authorization=>({authorization:'Bearer '+authorization});
 assert.equal((await stage.call(base+'/stream',{headers:{...wide,...token(seat.token)}})).status,401);
 assert.equal((await stage.call(base+'/stream',{headers:token(seat.token),cookie:gate})).status,404);
 const resume={body:{id:seat.id},cookie:gate+'; '+originalCookie,headers:{origin:stage.origin}};
 assert.equal((await stage.call(base+'/resume',resume)).status,404);
 const resumed=await stage.call(base+'/resume',{...resume,headers:{...resume.headers,...wide}});
 assert.equal(resumed.status,200);
 const player=await resumed.json();
 assert.equal(player.id,seat.id);assert.equal(player.wideTraining,true);
 const headers={...wide,...token(player.token)};
 const stream=await stage.call(base+'/stream',{headers,cookie:all,signal:controller.signal});
 assert.equal(stream.status,200);
 assert.equal((await stage.call(base+'/start-round',{body:{},headers,cookie:all})).status,200);
 const frame=await nextSnapshot(stream,s=>s.round?.phase==='finished');
 assert.deepEqual(frame.world,{width:1536,height:1056});
 assert.equal(frame.round.training,true);assert.equal(frame.round.ranking.length,3);
 assert.equal(frame.players.filter(p=>p.bot).length,2);
 const profile=await (await stage.call('/api/account/me',{cookie:all})).json();
 assert.equal(profile.balance,100);assert.deepEqual(profile.recentMatches,[]);
 assert.deepEqual(await (await stage.call('/api/account/history',{cookie:all})).json(),{matches:[],nextCursor:null});
 controller.abort();
 now+=8*86400000;
 assert.equal((await stage.call(base+'/stream',{headers,cookie:all})).status,401);
 assert.doesNotMatch(await (await stage.call('/online',{cookie:all})).text(),/id="wide-training"/);
});

test('unified factory omits staged wide access outside the gated temporary in-memory account configuration',async t=>{
 const work=await mkdtemp(join(tmpdir(),'snake-staged-wide-own-'));
 t.after(()=>rm(work,{recursive:true,force:true}));
 const gate=()=>false;
 const internal=()=>true;
 const adapter=createAccounts({dbPath:':memory:'});
 const shared={temporaryAccounts:true,dbPath:':memory:',requestGate:gate,stagedWideTrainingRequest:internal};
 for(const overrides of [
  {requestGate:undefined},
  {dbPath:join(work,'persistent.sqlite')},
  {temporaryAccounts:false},
  {accounts:adapter},
  {stagedWideTrainingRequest:undefined}
 ]){
  const server=await boot(t,makeUnifiedServer({...shared,...overrides}));
  assert.doesNotMatch(await (await server.call('/')).text(),/id="wide-training"/);
  assert.equal((await server.call('/room',{body:training,headers:wide})).status,400);
 }
});
