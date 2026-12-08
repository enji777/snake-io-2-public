import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {makeServer} from '../server.mjs';
import {makeQuickAdmissions} from '../quick-admission.mjs';

const proof=()=>randomBytes(32).toString('base64url');
async function boot(t,opts){
 const app=makeServer(opts);
 app.listen(0,'127.0.0.1');await once(app,'listening');t.after(()=>app.stop());
 const origin='http://127.0.0.1:'+app.address().port;
 function post(path,key,data={},extra={}){
  return fetch(origin+path,{method:'POST',signal:AbortSignal.timeout(6000),
   headers:{Origin:origin,'Content-Type':'application/json',...(key!==undefined?{'X-Snake-Quick-Attempt':key}:{}),...extra},body:JSON.stringify(data)});
 }
 return {post,origin,initial:(key,fields)=>post('/room',key,{mode:'quick',arena:'night',...fields}),
  confirm:(key,extra)=>post('/quick-admission',key,{},extra)};
}

test('simultaneous initial request and explicit confirmations keep one pre-stream Quick seat and identical scoped cookie',async t=>{
 let entered=0,release;
 const hold=new Promise(resolve=>{release=resolve;});
 const api=await boot(t,{matchAccounts:{identity:async()=>{if(++entered===2)release();await hold;return null;}}});
 const key=proof();
 const results=await Promise.all([api.initial(key),api.initial(key)]);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,201]);
 const cookie=results[0].headers.get('set-cookie');
 assert.match(cookie,/HttpOnly; SameSite=Strict$/);
 assert.equal(cookie,results[1].headers.get('set-cookie'));
 const [seat,duplicate]=await Promise.all(results.map(r=>r.json()));
 assert.equal(seat.quick,true);
 assert.deepEqual(seat,duplicate);
 const confirmed=await api.confirm(key);
 assert.equal(confirmed.status,200);assert.equal(confirmed.headers.get('set-cookie'),cookie);
 assert.deepEqual(await confirmed.json(),seat);
 const conflict=await api.initial(key,{arena:'ice'});
 assert.equal(conflict.status,409);assert.equal(conflict.headers.get('set-cookie'),null);
 const peer=await api.initial(proof());assert.equal(peer.status,201);
 const next=await peer.json();assert.equal(next.room,seat.room);assert.notEqual(next.id,seat.id);
});

test('confirmation of an unknown attempt never allocates; malformed, cross-origin and other modes are rejected',async t=>{
 const api=await boot(t,{maxRooms:1});
 const key=proof();
 const dispositions=await Promise.all([
  api.confirm(key),api.confirm(undefined),api.confirm('short'),
  api.confirm(key,{Origin:'https://other.invalid'}),
  api.confirm(key,{'Sec-Fetch-Site':'cross-site'}),
  api.post('/quick-admission',key,{mode:'quick'}),
  api.post('/room',key,{mode:'training'}),
 ]);
 assert.deepEqual(dispositions.map(r=>r.status),[404,400,400,403,403,400,400]);
 for(const r of dispositions){assert.equal(r.headers.get('set-cookie'),null);assert.deepEqual(Object.keys(await r.json()),['error']);}
 assert.equal((await api.initial(undefined)).status,201);
});

test('a live stream claims confirmation permanently; an expired or explicitly released seat cannot be reissued',async t=>{
 const api=await boot(t,{quickLeaseMs:300});
 const a=proof(),b=proof(),c=proof(),made=await api.initial(a);
 const seat=await made.json();assert.equal(made.status,201);
 const stream=await fetch(api.origin+'/room/'+seat.room+'/stream',{headers:{authorization:'Bearer '+seat.token}});
 assert.equal(stream.status,200);
 await stream.body.cancel();
 assert.equal((await api.confirm(a)).status,409);
 const freed=await api.initial(b),gone=await freed.json();
 assert.equal((await api.post('/room/'+gone.room+'/leave',undefined,{}, {authorization:'Bearer '+gone.token})).status,200);
 assert.equal((await api.confirm(b)).status,409);
 assert.equal((await api.initial(c)).status,201);
 await delay(350);
 assert.equal((await api.confirm(c)).status,409);
 assert.equal((await api.initial(c)).status,409);
 const fresh=await api.initial(proof());assert.equal(fresh.status,201);
});

test('using native resume before opening a stream also closes the old claim',async t=>{
 const api=await boot(t);
 const key=proof(),made=await api.initial(key),seat=await made.json();
 const cookie=made.headers.get('set-cookie').split(';',1)[0];
 const resumed=await api.post('/room/'+seat.room+'/resume',undefined,{id:seat.id},{Cookie:cookie});
 assert.equal(resumed.status,200);assert.notEqual((await resumed.json()).token,seat.token);
 const stale=await api.confirm(key);
 assert.equal(stale.status,409);assert.equal(stale.headers.get('set-cookie'),null);
});

test('bounded admission records hold digests and identifiers only and purge by original time',()=>{
 const table=makeQuickAdmissions({capacity:2,ttl:20});
 const r={code:'AAAAAA',arena:'night'},p={id:'abcdefgh1234',token:'not-stored'};
 const first=table.record('a',r,p,100);
 table.record('b',r,p,101);
 assert.equal(table.available(119),false);
 assert.deepEqual(table.find('a',119),{roomCode:r.code,seat:p.id,arena:r.arena,until:120});
 assert.equal(table.keyFor('a',p),first);
 assert.equal(table.find('a',120),null);
 assert.equal(table.available(120),true);
 assert.ok(table.find('b',120));
});
