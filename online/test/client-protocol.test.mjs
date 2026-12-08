import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {request} from 'node:http';
import {makeServer} from '../server.mjs';

const v1=['X-Snake-Protocol','1'];
const rejects=[
 ['X-Snake-Protocol','2'],
 ['x-snake-protocol',''],
 ['X-Snake-Protocol','01'],
 ['X-Snake-Protocol','1, 1'],
 ['X-Snake-Protocol','no-number'],
 ['X-Snake-Protocol','1','x-snake-protocol','1'],
 ['x-snake-protocol','1','X-Snake-Protocol','2']
];

async function boot(t,configuration={}){
 const effects={identity:0,eligibility:0,start:[],abort:0,record:0};
 const app=makeServer({roundOptions:{seconds:.65,countdown:.15},...configuration,matchAccounts:{
  identity:req=>{
   effects.identity++;
   const account=Number(req.headers['x-test-account']);
   return {rewardSeat:()=>{effects.eligibility++;return account||null;}};
  },
  start:payload=>{effects.start.push(payload);},
  abortStart:()=>{effects.abort++;return true;},
  record:()=>{effects.record++;return true;}
 }});
 const listening=once(app,'listening');
 app.listen(0,'127.0.0.1');
 await listening;
 const root='http://127.0.0.1:'+app.address().port;
 const controller=new AbortController();
 t.after(async()=>{controller.abort();await app.stop();});
 // The raw pair array deliberately sends repeated header lines intact;
 // Fetch/Headers would combine them before they reach the Node server.
 const post=(path,data,raw=[],token,account)=>new Promise((resolve,reject)=>{
  const payload=JSON.stringify(data);
  const headers=['Host',new URL(root).host,'Content-Type','application/json','Content-Length',String(Buffer.byteLength(payload)),...raw];
  if(token)headers.push('Authorization','Bearer '+token);
  if(account)headers.push('X-Test-Account',String(account));
  const req=request(root+path,{method:'POST',headers,signal:AbortSignal.timeout(6000)},res=>{
   let text='';
   res.setEncoding('utf8');
   res.on('data',chunk=>{text+=chunk;});
   res.on('error',reject);
   res.on('end',()=>{
    try{resolve({status:res.statusCode,cookie:res.headers['set-cookie'],body:JSON.parse(text)});}
    catch(error){reject(error);}
   });
  });
  req.on('error',reject);
  req.end(payload);
 });
 async function watch(seat,protocol){
  const res=await fetch(root+'/room/'+seat.room+'/stream',{
   headers:{Authorization:'Bearer '+seat.token,...(protocol?{'X-Snake-Protocol':protocol}:{})},signal:AbortSignal.any([controller.signal,AbortSignal.timeout(6000)])
  });
  assert.equal(res.status,200);
  const reader=res.body.getReader(),decoder=new TextDecoder();
  let q='';
  return async()=>{
   for(;;){
    const i=q.indexOf('\n\n');
    if(i<0){const {value,done}=await reader.read();assert.equal(done,false);q+=decoder.decode(value,{stream:true});continue;}
    const event=q.slice(0,i);q=q.slice(i+2);
    if(event.startsWith('event: snapshot\ndata: '))return JSON.parse(event.slice('event: snapshot\ndata: '.length));
   }
  };
 }
 return {post,effects,watch};
}

function denied(r,status=409,error='client_upgrade_required'){
 assert.equal(r.status,status);
 assert.equal(r.cookie,undefined);
 assert.deepEqual(r.body,{error});
}
function joined(r){
 assert.equal(r.status,201);
 assert.ok(r.cookie?.length);
 assert.ok(r.body.token);
 return r.body;
}

test('invalid protocol create has no cookie, storage access, or room; legacy retry creates sandbox',async t=>{
 const app=await boot(t,{maxRooms:1});
 denied(await app.post('/room',{mode:null},rejects[0]),400,'invalid_mode');
 for(const raw of rejects)denied(await app.post('/room',{},raw));
 assert.equal(app.effects.identity,0);
 const old=joined(await app.post('/room',{}));
 assert.equal(old.mode,'sandbox');
 assert.equal(app.effects.identity,1);
});

test('protocol 1 can create; invalid invites do not allocate and legacy/v1 invite uses real room mode',async t=>{
 const app=await boot(t,{maxRooms:1,maxPlayers:3});
 const room=joined(await app.post('/room',{mode:'sandbox'},v1));
 for(const raw of rejects)denied(await app.post('/room',{code:room.room,mode:'timed'},raw));
 assert.equal(app.effects.identity,1);
 const old=joined(await app.post('/room',{code:room.room}));
 const supported=joined(await app.post('/room',{code:room.room,mode:'timed'},v1));
 assert.equal(old.room,room.room);assert.equal(supported.room,room.room);
 assert.equal(old.mode,'sandbox');assert.equal(supported.mode,'sandbox');
 assert.equal(new Set([room.id,old.id,supported.id]).size,3);
 assert.equal(app.effects.identity,3);
});

for(const accepted of [[],v1]){
 test('ordinary authenticated start rejects unsupported fields without eligibility/durable work, then '+(accepted.length?'v1':'legacy')+' starts',async t=>{
  const app=await boot(t,{maxRooms:1,maxPlayers:2});
  const host=joined(await app.post('/room',{mode:'timed'},[],undefined,7));
  const guest=joined(await app.post('/room',{code:host.room},v1,undefined,8));
  const next=await app.watch(host);
  await app.watch(guest);
  const initial=await next();
  assert.equal(initial.round.phase,'waiting');
  assert.equal(initial.round.number,0);
  const start='/room/'+host.room+'/start-round';
  denied(await app.post(start,{},rejects[0]),401,'session_unavailable');
  denied(await app.post(start,{},rejects[0],guest.token),403,'not_host');
  for(const raw of rejects)denied(await app.post(start,{},raw,host.token));
  const still=await next();
  assert.equal(still.round.phase,'waiting');
  assert.equal(still.round.number,0);
  assert.deepEqual(still.players.map(p=>p.id),initial.players.map(p=>p.id));
  assert.deepEqual(app.effects,{identity:2,eligibility:0,start:[],abort:0,record:0});
  const retry=await app.post(start,{},accepted,host.token);
  assert.equal(retry.status,200);
  assert.equal(retry.cookie,undefined);
  assert.equal(retry.body.round.number,1);
  assert.equal(retry.body.round.phase,'countdown');
  assert.equal(app.effects.eligibility,2);
  assert.equal(app.effects.start.length,1);
  assert.deepEqual(app.effects.start[0].roster.map(p=>p.account),[7,8]);
 });
}

test('nonordinary training start and streaming are not version gated',async t=>{
 const app=await boot(t,{maxRooms:1});
 const host=joined(await app.post('/room',{mode:'training'},v1,undefined,7));
 const next=await app.watch(host,'2');
 assert.equal((await next()).round.phase,'waiting');
 const started=await app.post('/room/'+host.room+'/start-round',{},rejects[0],host.token);
 assert.equal(started.status,200);
 assert.equal(app.effects.eligibility,0);
 assert.deepEqual(app.effects.start,[]);
});
