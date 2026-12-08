import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join as pathJoin} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';
import {makeUnifiedServer} from '../server.mjs';
import {makeServer} from '../online/server.mjs';

const quick=(nick,arena='ice')=>({mode:'quick',nick,arena});
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
async function eventually(check,message){
 const deadline=Date.now()+4000;
 while(Date.now()<deadline){if(await check())return;await delay(25);}
 assert.fail(message);
}
async function serve(service){
 service.listen(0,'127.0.0.1');await once(service,'listening');
 const base='http://127.0.0.1:'+service.address().port;
 const call=(route,{cookie,token,data,method=data===undefined?'GET':'POST',signal}={})=>fetch(base+route,{
  method,signal:signal??AbortSignal.timeout(6000),
  headers:{...(cookie?{cookie}:{}),...(token?{authorization:'Bearer '+token}:{}),...(data?{'content-type':'application/json'}:{})},
  body:data===undefined?undefined:JSON.stringify(data)
 });
 const joinRaw=(data,cookie)=>call('/room',{data,cookie});
 const join=async(data,cookie)=>{const r=await joinRaw(data,cookie);assert.equal(r.status,201);return r.json();};
 const op=(p,name,options={})=>call('/room/'+p.room+'/'+name,{method:'POST',token:p.token,...options});
 const profile=async cookie=>{const r=await call('/api/account/me',{cookie});assert.equal(r.status,200);return r.json();};
 const register=async username=>{
  const r=await call('/api/account/register',{data:{username,password:'synthetic-merge-passphrase-147'}});
  assert.equal(r.status,201);
  return {cookie:r.headers.get('set-cookie').split(';',1)[0],...(await r.json())};
 };
 async function watch(p){
  const abort=new AbortController(),signal=AbortSignal.any([abort.signal,AbortSignal.timeout(6000)]);
  let response;
  for(let n=0;n<20;n++){
   response=await op(p,'stream',{method:'GET',signal});
   if(response.status!==409)break;
   assert.equal((await response.json()).error,'already_streaming');
   await delay(15);
  }
  assert.equal(response.status,200);
  const reader=response.body.getReader(),decoder=new TextDecoder();let pending='';
  return {close:async()=>{abort.abort();await reader.cancel().catch(()=>{});},phase:async phase=>{
   for(;;){
    const end=pending.indexOf('\n\n');
    if(end<0){const {value,done}=await reader.read();assert.ok(!done,'snapshot stream closed');pending+=decoder.decode(value,{stream:true});continue;}
    const event=pending.slice(0,end);pending=pending.slice(end+2);
    if(!event.startsWith('event: snapshot\ndata: '))continue;
    const frame=JSON.parse(event.slice(event.indexOf('\ndata: ')+7));
    if(frame.round?.phase===phase)return frame;
   }
  }};
 }
 return {service,call,joinRaw,join,op,profile,register,watch};
}
async function sqliteServer(t,config={}){
 const directory=await mkdtemp(pathJoin(tmpdir(),'snake-merge-'));
 const dbPath=pathJoin(directory,'accounts.sqlite'),services=[];
 t.after(async()=>{for(const s of services)await s.stop();await rm(directory,{recursive:true,force:true});});
 const start=async()=>{
  const service=makeUnifiedServer({dbPath,roundOptions:{seconds:.4,countdown:.12},...config});
  services.push(service);return serve(service);
 };
 return {...await start(),dbPath,restart:async()=>{for(const s of services)await s.stop();return start();}};
}
function receipts(dbPath){
 const db=new DatabaseSync(dbPath,{readOnly:true});
 try{return {
  finals:db.prepare('SELECT count(*) n FROM match_finals').get().n,
  queued:db.prepare('SELECT count(*) n FROM match_outbox').get().n,
  awards:db.prepare("SELECT count(*) n FROM ledger WHERE action_key LIKE 'match:%'").get().n
 };}finally{db.close();}
}

test('unified quick matches keep owned skins but never pay accounts or guests across reconnect and requeue',async t=>{
 const api=await sqliteServer(t),a=await api.register('Quick_Account_One'),b=await api.register('Quick_Account_Two');
 assert.equal((await api.call('/api/account/buy',{cookie:a.cookie,data:{itemId:'mint',requestId:'merge-owned-skin'}})).status,200);
 assert.equal((await api.call('/api/account/equip',{cookie:a.cookie,data:{itemId:'mint'}})).status,200);
 const p=await api.join(quick('Первый'),a.cookie),first=await api.watch(p);
 t.after(()=>first.close());
 await first.phase('waiting');
 const q=await api.join(quick('Второй'),b.cookie),second=await api.watch(q);
 t.after(()=>second.close());
 assert.equal(p.room,q.room);assert.equal(p.quick,true);assert.equal(q.quick,true);
 const active=await first.phase('active');
 assert.equal(active.players.find(row=>row.id===p.id).skin,'mint');
 assert.equal(active.players.find(row=>row.id===p.id).color,'#55f3a5');
 await second.close();
 const final=await first.phase('finished');
 const resumed=await api.watch(q);t.after(()=>resumed.close());
 assert.deepEqual((await resumed.phase('finished')).round,final.round);
 assert.equal(final.round.ranking.length,2);
 assert.equal((await api.op(p,'start-round')).status,409);
 for(const [account,balance] of [[a,40],[b,100]]){
  const profile=await api.profile(account.cookie);assert.equal(profile.balance,balance);assert.deepEqual(profile.recentMatches,[]);
 }
 assert.deepEqual(receipts(api.dbPath),{finals:0,queued:0,awards:0});

 // The UI's quick rematch uses leave followed by another quick join.
 assert.equal((await api.op(p,'leave')).status,200);
 assert.equal((await api.op(q,'leave')).status,200);
 const fresh=await api.join(quick('Ещё матч'),a.cookie);
 const guest=await api.join({...quick('Гость'),userId:a.id,accountId:a.id,coins:500,skin:'mint'});
 assert.notEqual(fresh.room,p.room);assert.equal(fresh.room,guest.room);
 assert.equal(fresh.quick,true);assert.equal(guest.quick,true);
 const x=await api.watch(fresh),y=await api.watch(guest);t.after(()=>Promise.all([x.close(),y.close()]));
 const restarted=await x.phase('active');
 assert.equal(restarted.round.number,1);assert.equal(restarted.players.length,2);
 assert.equal(restarted.players.find(row=>row.id===guest.id).skin,undefined);
 const nextFinal=await x.phase('finished');
 assert.deepEqual((await y.phase('finished')).round,nextFinal.round);
 assert.equal((await api.profile(a.cookie)).balance,40);
 assert.equal((await api.profile(b.cookie)).balance,100);
 assert.deepEqual((await api.profile(a.cookie)).recentMatches,[]);
 assert.deepEqual(receipts(api.dbPath),{finals:0,queued:0,awards:0});
});

test('asynchronous account lookup cannot place concurrent quick joins into a three-player room',async t=>{
 const gate=deferred(),bothWaiting=deferred(),recorded=[];
 let gated=false,lookups=0;
 const service=makeServer({maxPlayers:8,roundOptions:{seconds:.4,countdown:.12},matchAccounts:{
  identity:async()=>{
   if(gated){if(++lookups===2)bothWaiting.resolve();await gate.promise;}
   return {skin:'mint',rewardSeat:()=>123};
  },record:payload=>recorded.push(payload)
 }});
 const api=await serve(service);t.after(()=>service.stop());t.after(()=>gate.resolve());
 const host=await api.join(quick('Ждёт')),watcher=await api.watch(host);t.after(()=>watcher.close());
 await watcher.phase('waiting');gated=true;
 const pending=Promise.all([api.join(quick('Заявка A')),api.join(quick('Заявка B'))]);
 await Promise.race([bothWaiting.promise,delay(2500).then(()=>{throw Error('account lookups did not overlap');})]);
 gate.resolve();const entered=await pending;
 assert.equal(lookups,2);
 const peers=entered.filter(p=>p.room===host.room),others=entered.filter(p=>p.room!==host.room);
 assert.equal(peers.length,1);assert.equal(others.length,1);
 const peerWatch=await api.watch(peers[0]),otherWatch=await api.watch(others[0]);
 t.after(()=>Promise.all([peerWatch.close(),otherWatch.close()]));
 const active=await watcher.phase('active'),waiting=await otherWatch.phase('waiting');
 assert.deepEqual(active.players.map(p=>p.id).sort(),[host.id,peers[0].id].sort());
 assert.equal(waiting.players.length,1);assert.equal(waiting.round.number,0);
 assert.ok(active.players.every(p=>p.skin==='mint'));
 await watcher.phase('finished');
 assert.deepEqual(recorded,[],'quick mode must never create a reward receipt');
});

for(const disconnectAt of ['countdown','active'])test('expired '+disconnectAt+' sessions still persist one timed final and one award across restart',async t=>{
 const api=await sqliteServer(t,{sessionMs:80,emptyMs:40,maxRooms:1,roundOptions:{seconds:.8,countdown:.4}});
 const account=await api.register('Expired_'+disconnectAt),p=await api.join({mode:'timed',arena:'night'},account.cookie);
 const stream=await api.watch(p);t.after(()=>stream.close());
 assert.equal((await api.op(p,'start-round')).status,200);
 await stream.phase(disconnectAt);await stream.close();
 await eventually(async()=>(await api.profile(account.cookie)).balance===110,'expired match did not settle');
 assert.deepEqual(receipts(api.dbPath),{finals:1,queued:0,awards:1});
 const history=(await api.profile(account.cookie)).recentMatches;
 assert.equal(history.length,1);assert.equal(history[0].coins,10);assert.equal(history[0].players,1);
 const old=await api.op(p,'stream',{method:'GET'});
 assert.ok([401,404].includes(old.status),'an expired player token must not restore a new seat');
 // Once the final has been persisted, the empty room must release its capacity.
 await delay(100);
 const replacement=await api.join({mode:'timed'});assert.notEqual(replacement.room,p.room);
 const restarted=await api.restart();
 assert.equal((await restarted.profile(account.cookie)).balance,110);
 assert.deepEqual((await restarted.profile(account.cookie)).recentMatches,history);
 assert.deepEqual(receipts(api.dbPath),{finals:1,queued:0,awards:1});
});

test('a pending final blocks new joins and starts, survives reconnect, and is recorded once',async t=>{
 const receipt=deferred(),records=[];
 const service=makeServer({roundOptions:{seconds:.24,countdown:.08},matchAccounts:{
  identity:async()=>({rewardSeat:()=>123}),
  record:payload=>{records.push(payload);return receipt.promise;}
 }});
 const api=await serve(service);t.after(()=>service.stop());t.after(()=>receipt.resolve());
 const p=await api.join({mode:'timed'}),live=await api.watch(p);t.after(()=>live.close());
 assert.equal((await api.op(p,'start-round')).status,200);
 const settling=await live.phase('settling');
 assert.deepEqual(settling.round.ranking,[]);assert.equal(settling.round.cause,null);
 for(const response of [await api.joinRaw({code:p.room}),await api.op(p,'start-round')]){
  assert.equal(response.status,409);assert.equal((await response.json()).error,'settlement_pending');
 }
 await live.close();const reconnected=await api.watch(p);t.after(()=>reconnected.close());
 assert.deepEqual((await reconnected.phase('settling')).round,settling.round);
 assert.equal(records.length,1,'an in-flight receipt must not be submitted twice');
 receipt.resolve();const final=await reconnected.phase('finished');
 assert.equal(final.round.number,1);assert.equal(final.round.ranking[0].id,p.id);
 await reconnected.close();const confirmed=await api.watch(p);t.after(()=>confirmed.close());
 assert.deepEqual((await confirmed.phase('finished')).round,final.round);
 assert.equal(records.length,1);assert.equal(records[0].ranking[0].id,p.id);
 assert.deepEqual(records[0].awards,[{userId:123,coins:10,seat:p.id}]);
});
