import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {makeServer} from '../server.mjs';

async function boot(t,configuration={}){
 let identityReads=0;
 const app=makeServer({...configuration,matchAccounts:{async identity(){identityReads++;return null;}}});
 const listening=once(app,'listening');
 app.listen(0,'127.0.0.1');
 await listening;
 t.after(()=>app.stop());
 const root='http://127.0.0.1:'+app.address().port;
 const post=data=>fetch(root+'/room',{method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify(data),signal:AbortSignal.timeout(6000)});
 return {post,identityReads:()=>identityReads};
}

async function denied(r,status,error){
 assert.equal(r.status,status);
 assert.equal(r.headers.get('set-cookie'),null);
 assert.deepEqual(await r.json(),{error});
}

async function joined(r){
 assert.equal(r.status,201);
 assert.ok(r.headers.get('set-cookie'));
 const seat=await r.json();
 for(const key of ['room','id','token'])assert.ok(typeof seat[key]==='string'&&seat[key].length>0);
 return seat;
}

test('explicit invalid creation modes have no identity, cookie, or room allocation; omission retains sandbox',async t=>{
 const app=await boot(t,{maxRooms:1});
 for(const mode of ['future_mode','',null,false,2,[],{}]){
  await denied(await app.post({mode}),400,'invalid_mode');
 }
 assert.equal(app.identityReads(),0);
 const seat=await joined(await app.post({}));
 assert.equal(seat.mode,'sandbox');
 assert.equal(seat.training,false);
 assert.equal(app.identityReads(),1);
});

test('bad invite modes allocate no seat; the known selector cannot change the room’s authoritative mode',async t=>{
 const app=await boot(t,{maxRooms:1,maxPlayers:3});
 const host=await joined(await app.post({mode:'sandbox',arena:'ice'}));
 await denied(await app.post({code:host.room,mode:'not_a_mode'}),400,'invalid_mode');
 await denied(await app.post({code:host.room,mode:'quick'}),400,'quick_code_not_allowed');
 assert.equal(app.identityReads(),1);
 const legacy=await joined(await app.post({code:host.room}));
 const differentSelector=await joined(await app.post({code:host.room,mode:'timed'}));
 for(const guest of [legacy,differentSelector]){
  assert.equal(guest.room,host.room);
  assert.equal(guest.mode,'sandbox');
  assert.equal(guest.arena,'ice');
  assert.equal(guest.training,false);
 }
 assert.equal(new Set([host.id,legacy.id,differentSelector.id]).size,3);
 assert.equal(app.identityReads(),3);
 await denied(await app.post({code:host.room}),409,'room_full');
});

test('all supported explicit creation modes preserve their timer, training, and quick flags',async t=>{
 const app=await boot(t,{maxRooms:4});
 const cases=[
  {mode:'timed',result:'timed'},
  {mode:'sandbox',result:'sandbox'},
  {mode:'training',result:'timed',training:true},
  {mode:'quick',result:'timed',quick:true}
 ];
 const allocated=[];
 for(const {mode,result,training=false,quick} of cases){
  const seat=await joined(await app.post({mode}));
  assert.equal(seat.mode,result);
  assert.equal(seat.training,training);
  assert.equal(seat.quick,quick);
  allocated.push(seat.room);
 }
 assert.equal(new Set(allocated).size,4);
 assert.equal(app.identityReads(),4);
});
