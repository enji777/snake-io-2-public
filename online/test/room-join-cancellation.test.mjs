import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {setImmediate as turn} from 'node:timers/promises';
import {makeServer} from '../server.mjs';

async function fixture(t,limits){
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 let delayed=false;
 const app=makeServer({...limits,matchAccounts:{
  async identity(req){
   if(delayed){delayed=false;entered.resolve({closed:once(req.socket,'close')});await release.promise;}
   return null;
  }
 }});
 app.listen(0,'127.0.0.1');await once(app,'listening');
 t.after(()=>{release.resolve();return app.stop();});
 const origin='http://127.0.0.1:'+app.address().port;
 const post=(body,signal)=>fetch(origin+'/room',{method:'POST',
  headers:{'content-type':'application/json'},body:JSON.stringify(body),
  signal:signal??AbortSignal.timeout(3000)});
 return {post,async abandon(body){
  delayed=true;
  const controller=new AbortController();
  const outcome=post(body,controller.signal).then(()=>null,error=>error);
  const witness=await entered.promise;
  controller.abort();
  assert.equal((await outcome)?.name,'AbortError');
  await witness.closed;
  release.resolve();
  await turn();
 }};
}

test('abandoning a waiting create frees the one normal room slot',async t=>{
 const h=await fixture(t,{maxRooms:1});
 await h.abandon({mode:'timed',nick:'Cancelled'});
 const current=await h.post({mode:'timed',nick:'Accepted'});
 assert.equal(current.status,201);
 assert.equal((await current.json()).mode,'timed');
});

test('abandoning a delayed invite admission leaves the final open seat available',async t=>{
 const h=await fixture(t,{maxPlayers:2});
 const room=(await (await h.post({mode:'timed',nick:'Host'})).json()).room;
 await h.abandon({code:room,nick:'Cancelled'});
 const peer=await h.post({code:room,nick:'Accepted'});
 assert.equal(peer.status,201);
 assert.equal((await peer.json()).room,room);
});

test('two actual new quick arrivals can pair after an abandoned lookup',async t=>{
 const h=await fixture(t,{maxRooms:1,maxPlayers:2});
 await h.abandon({mode:'quick',nick:'Cancelled'});
 const first=await h.post({mode:'quick',nick:'First'});
 const second=await h.post({mode:'quick',nick:'Second'});
 assert.equal(first.status,201);
 assert.equal(second.status,201);
 const a=await first.json(),b=await second.json();
 assert.equal(a.room,b.room);assert.notEqual(a.id,b.id);
});
