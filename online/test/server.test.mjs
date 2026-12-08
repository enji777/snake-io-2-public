import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {makeServer} from '../server.mjs';
import {makeRoom, addPlayer, applyInput, respawn, step, world, expirePlayer} from '../game.mjs';
async function setup(t,opts){
  const server=makeServer(opts);server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>server.stop());return 'http://127.0.0.1:'+server.address().port;
}
const post=(base,path,data,token)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(data),signal:AbortSignal.timeout(3000)});
async function join(base,data){const r=await post(base,'/room',data);assert.equal(r.status,201);return r.json()}
async function stream(base,user){
  const ctrl=new AbortController(),timeout=setTimeout(()=>ctrl.abort(),3000);
  const r=await fetch(base+'/room/'+user.room+'/stream',{headers:{Authorization:'Bearer '+user.token},signal:ctrl.signal});assert.equal(r.status,200);
  const reader=r.body.getReader(),dec=new TextDecoder();let pending='';
  return {close(){clearTimeout(timeout);ctrl.abort()},async next(event,predicate=()=>true){
    for(;;){
      let i;while((i=pending.indexOf('\n\n'))>=0){
        const msg=pending.slice(0,i);pending=pending.slice(i+2);
        if(!msg.startsWith('event: '+event+'\n'))continue;
        const data=JSON.parse(msg.split('\n')[1].slice(6));
        if(predicate(data))return data;
      }
      const {value,done}=await reader.read();if(done)throw Error('stream ended');pending+=dec.decode(value,{stream:true});
    }
  }};
}
test('real HTTP: two clients interact in same room; input belongs only to its session; reconnect keeps identity',async t=>{
  const base=await setup(t);const a=await join(base,{nick:'Первый'}), b=await join(base,{nick:'Второй',code:a.room});
  const ra=await stream(base,a),rb=await stream(base,b);t.after(()=>{ra.close();rb.close()});
  assert.equal((await ra.next('welcome')).id,a.id);assert.equal((await rb.next('welcome')).id,b.id);
  const x=await ra.next('snapshot'), y=await rb.next('snapshot');
  assert.deepEqual(new Set(x.players.map(p=>p.id)),new Set([a.id,b.id]));
  assert.deepEqual(new Set(y.players.map(p=>p.id)),new Set([a.id,b.id]));
  assert.ok(x.players.every(p=>!('token' in p)));
  const endpoint='/room/'+a.room+'/input';
  assert.equal((await post(base,endpoint,{seq:1,angle:Math.PI/2,boost:true})).status,401);
  assert.equal((await post(base,endpoint,{seq:1,angle:4,boost:false},a.token)).status,400);
  const rsp=await post(base,endpoint,{seq:1,angle:Math.PI/2,boost:true,x:9999,score:9999},a.token);
  assert.deepEqual(await rsp.json(),{ok:true,seq:1});
  assert.deepEqual(await (await post(base,endpoint,{seq:1,angle:0,boost:false},a.token)).json(),{ok:true,seq:1});
  const own=s=>s.players.find(p=>p.id===a.id), teammate=s=>s.players.find(p=>p.id===b.id);
  const moved=await rb.next('snapshot',s=>s.tick>y.tick&&own(s).y>own(y).y+3);
  assert.ok(teammate(moved).x>teammate(y).x);assert.notEqual(own(moved).x,9999);assert.ok(own(moved).score<9999);
  ra.close();
  let resumed;
  for(let i=0;i<5;i++){
    try {resumed=await stream(base,a);break}catch(e){if(i===4)throw e;await new Promise(r=>setTimeout(r,25));}
  }
  t.after(()=>resumed.close());
  assert.deepEqual(await resumed.next('welcome'),{id:a.id,seq:1});
  assert.equal((await resumed.next('snapshot')).players.length,2);
});
test('real HTTP: separate rooms, capacity limits, wrong room, static app',async t=>{
  const base=await setup(t,{maxPlayers:1,maxRooms:2});const a=await join(base,{nick:'A'}),b=await join(base,{nick:'B'});
  assert.notEqual(a.room,b.room);
  const ss=await stream(base,a);t.after(()=>ss.close());
  assert.deepEqual((await ss.next('snapshot')).players.map(p=>p.id),[a.id]);
  assert.equal((await post(base,'/room',{code:a.room})).status,409);
  assert.equal((await post(base,'/room',{})).status,503);
  assert.equal((await post(base,'/room',{code:'?'})).status,400);
  assert.equal((await post(base,'/room',{code:'ZZZZZZ'})).status,404);
  assert.equal((await post(base,'/room/'+b.room+'/input',{seq:1,angle:0,boost:false},a.token)).status,401);
  assert.equal((await post(base,'/room/'+a.room+'/respawn',{},a.token)).status,409);
  const index=await fetch(base);assert.equal(index.status,200);assert.match(await index.text(),/Онлайн|ОНЛАЙН/);
  assert.match((await fetch(base+'/client.js')).headers.get('content-type'),/javascript/);
});
test('food, wall death, respawn and sequence are authoritative',()=>{
  const room=makeRoom('ABCDEF'),p=addPlayer(room,'P');room.food.splice(0,room.food.length,{x:p.x+5,y:p.y});
  step(room);assert.equal(p.score,1);assert.equal(room.food.length,35);
  p.x=world.width-2;p.heading=p.turn=0;
  step(room);assert.equal(p.alive,false);
  assert.equal(applyInput(p,{seq:2,angle:0,boost:true}),'ok');
  assert.equal(applyInput(p,{seq:1,angle:1,boost:false}),'stale');
  assert.equal(respawn(room,p),true);assert.equal(p.score,0);assert.equal(p.seq,2);assert.equal(p.alive,true);
});
test('head-to-head collision downs both players',()=>{
  const room=makeRoom('ABCDEF'), a=addPlayer(room,'A'),b=addPlayer(room,'B');
  Object.assign(a,{x:300,y:300,heading:0,turn:0,shield:0});
  Object.assign(b,{x:314,y:300,heading:Math.PI,turn:Math.PI,shield:0});
  step(room);assert.equal(a.alive,false);assert.equal(b.alive,false);
});
test('optional integration hook precedes built-in routing and its own headers are preserved',async t=>{
  const base=await setup(t,{async handleExtra(req,res,url){
    if(url.pathname!=='/')return false;
    res.writeHead(200,{'Content-Type':'text/plain'});res.end('landing');return true;
  }});
  const r=await fetch(base);assert.equal(await r.text(),'landing');assert.equal(r.headers.get('content-security-policy'),null);
  const online=await fetch(base+'/online');assert.equal(online.status,200);assert.match(await online.text(),/ОНЛАЙН-АЛЬФА/);
});
test('a solo countdown and timed match finish without any stream, then reconnect with the same result',async t=>{
  const base=await setup(t,{roundOptions:{seconds:.36,countdown:.16}});
  const a=await join(base,{nick:'Solo',mode:'timed'}),live=await stream(base,a);
  t.after(()=>live.close());
  const start='/room/'+a.room+'/start-round';
  assert.equal((await post(base,start,{},a.token)).status,200);
  await live.next('snapshot',s=>s.round.phase==='countdown');
  live.close();
  await new Promise(resolve=>setTimeout(resolve,750));
  const resumed=await stream(base,a);t.after(()=>resumed.close());
  assert.equal((await resumed.next('welcome')).id,a.id);
  const first=await resumed.next('snapshot');
  assert.equal(first.round.phase,'finished');
  assert.equal(first.round.cause,'time');
  assert.equal(first.round.ranking[0].id,a.id);
});
test('ice is server-owned: both guests observe the same drift, and night keeps classic steering',async t=>{
  const base=await setup(t);
  assert.equal((await post(base,'/room',{arena:'bogus'})).status,400);
  const a=await join(base,{nick:'A',arena:'ice'}), b=await join(base,{nick:'B',code:a.room,arena:'night'}), night=await join(base,{nick:'Night'});
  assert.equal(a.arena,'ice');assert.equal(b.arena,'ice');assert.equal(night.arena,'night');
  const sa=await stream(base,a),sb=await stream(base,b),sn=await stream(base,night);
  t.after(()=>[sa,sb,sn].forEach(s=>s.close()));
  await Promise.all([sa.next('snapshot'),sb.next('snapshot'),sn.next('snapshot')]);
  const aim=Math.PI/2;
  for(const p of [a,night])assert.equal((await post(base,'/room/'+p.room+'/input',{seq:1,angle:aim,boost:false},p.token)).status,200);
  const find=(s,p)=>s.players.find(x=>x.id===p.id);
  const xa=await sa.next('snapshot',s=>find(s,a).spin>0);
  const xb=await sb.next('snapshot',s=>s.tick===xa.tick);
  assert.equal(xa.arena,'ice');assert.equal(xb.arena,'ice');
  assert.deepEqual(find(xa,a),find(xb,a));
  assert.ok(find(xa,a).heading>0&&find(xa,a).heading<.1);
  const classic=await sn.next('snapshot',s=>find(s,night).heading>0);
  assert.equal(classic.arena,'night');assert.equal(find(classic,night).heading,.384);assert.equal(find(classic,night).spin,undefined);
});
for(const arena of ['night','ice'])test('training room on '+arena+': host, human slots, bots, shared finish and rematch',async t=>{
  const base=await setup(t,{maxPlayers:2,roundOptions:{seconds:.42,countdown:.12}});
  const a=await join(base,{nick:'Host',mode:'training',arena});
  const b=await join(base,{nick:'Guest',mode:'sandbox',code:a.room});
  assert.equal(a.training,true);assert.equal(b.training,true);assert.equal(b.arena,arena);
  assert.equal((await post(base,'/room',{code:a.room})).status,409);
  const x=await stream(base,a), y=await stream(base,b);t.after(()=>[x,y].forEach(s=>s.close()));
  const wait=await x.next('snapshot');
  assert.equal(wait.round.host,a.id);
  assert.equal(wait.training,true);assert.equal(wait.round.training,true);
  assert.equal(wait.players.filter(p=>p.bot).length,2);
  assert.ok(wait.players.every(p=>!('token' in p)));
  const start='/room/'+a.room+'/start-round';
  assert.equal((await post(base,start,{},b.token)).status,403);
  assert.equal((await post(base,start,{},a.token)).status,200);
  const moving=await x.next('snapshot',s=>s.round.phase==='active'&&s.players.some(p=>p.bot&&p.bodySerial>0));
  const other=await y.next('snapshot',s=>s.tick===moving.tick&&s.round.phase==='active');
  assert.deepEqual(moving.players.filter(p=>p.bot),other.players.filter(p=>p.bot));
  const final=await x.next('snapshot',s=>s.round.phase==='finished'), second=await y.next('snapshot',s=>s.round.phase==='finished');
  assert.equal(final.round.training,true);assert.equal(final.round.ranking.filter(p=>p.bot).length,2);
  assert.deepEqual(final.round.ranking,second.round.ranking);
  assert.equal((await post(base,start,{},a.token)).status,200);
  const replay=await x.next('snapshot',s=>s.round.number===2&&s.round.phase==='countdown');
  assert.equal(replay.round.host,a.id);assert.ok(replay.players.filter(p=>p.bot).every(p=>p.alive&&p.score===0&&p.bodySerial===0));
});
test('training bots cannot keep a room open after the last human expires',async t=>{
  const base=await setup(t,{maxRooms:1,sessionMs:50,emptyMs:70});
  const a=await join(base,{mode:'training'}), s=await stream(base,a);
  t.after(()=>s.close());await s.next('snapshot');s.close();
  assert.equal((await post(base,'/room',{})).status,503);
  await new Promise(resolve=>setTimeout(resolve,240));
  const b=await join(base,{mode:'timed'});
  assert.equal(b.training,false);assert.notEqual(b.room,a.room);
});

test('a disconnected living player still advances and takes part in head-to-head collisions',()=>{
 const room=makeRoom('ABCDEF'), lost=addPlayer(room,'Lost'), online=addPlayer(room,'Online');
 Object.assign(lost,{x:300,y:300,heading:0,turn:0,shield:0,seen:1,boost:false,body:[]});
 Object.assign(online,{x:314,y:300,heading:Math.PI,turn:Math.PI,shield:0,seen:10000,body:[]});
 online.streams.add({});
 step(room,.04,10000);
 assert.ok(lost.x>300);
 assert.equal(lost.alive,false);assert.equal(online.alive,false);
});
test('solo sandbox keeps moving during a drop and ignores disconnected controls',async t=>{
 const base=await setup(t);
 const a=await join(base,{nick:'Solo',mode:'sandbox'}), link=await stream(base,a);
 t.after(()=>link.close());
 const s0=await link.next('snapshot');
 const p0=s0.players.find(p=>p.id===a.id);
 const endpoint='/room/'+a.room+'/input';
 const valid=await post(base,endpoint,{seq:1,angle:Math.atan2(352-p0.y,512-p0.x),boost:true},a.token);
 assert.equal(valid.status,200);await valid.json();
 const s1=await link.next('snapshot',f=>f.players.find(p=>p.id===a.id)?.ack===1);
 link.close();
 await new Promise(resolve=>setTimeout(resolve,2250));
 const lost=await post(base,endpoint,{seq:2,angle:0,boost:true},a.token);
 assert.equal(lost.status,409);assert.equal((await lost.json()).error,'stream_required');
 const resumed=await stream(base,a);t.after(()=>resumed.close());
 assert.deepEqual(await resumed.next('welcome'),{id:a.id,seq:1});
 const snap=await resumed.next('snapshot'), own=snap.players.find(p=>p.id===a.id);
 assert.ok(snap.tick-s1.tick>35);assert.equal(own.boost,false);
 assert.notDeepEqual([own.x,own.y],[s1.players[0].x,s1.players[0].y]);
});

test('expiring a live seat preserves its score and does not rewrite a finished result',()=>{
 const room=makeRoom('ABCDEF'),live=addPlayer(room,'Live'),finished=addPlayer(room,'Finished');
 live.score=7;finished.score=4;
 const row={id:live.id,score:2},later={id:finished.id,score:4};
 room.round={phase:'active',players:new Map([[live.id,row],[finished.id,later]])};
 expirePlayer(room,live);
 assert.equal(live.alive,false);assert.equal(room.players.has(live.id),false);
 assert.deepEqual(row,{id:live.id,score:7,disconnectReason:'disconnect_timeout'});
 room.round.phase='finished';
 expirePlayer(room,finished);
 assert.deepEqual(later,{id:finished.id,score:4});
});
