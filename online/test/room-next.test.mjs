import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {makeRoom,addPlayer} from '../game.mjs';
import {makeServer} from '../server.mjs';

test('a queued seat has no living body and consumes none of the active round random stream',()=>{
 const room=makeRoom('QROOM2','ice');
 room.random=()=>{throw Error('queued admission changed live RNG');};
 const p=addPlayer(room,'Queued',{deferSpawn:true});
 assert.equal(p.queuedNext,true);assert.equal(p.alive,false);assert.deepEqual(p.body,[]);
 assert.equal(p.score,0);assert.equal(room.players.size,1);
});

test('ready is seat-scoped and round-scoped; next seat cannot alter a committed round',async t=>{
 const app=makeServer({maxPlayers:2,roundOptions:{seconds:.65,countdown:.36}});
 const rootReady=once(app,'listening');app.listen(0,'127.0.0.1');await rootReady;
 const root='http://127.0.0.1:'+app.address().port,abort=new AbortController();
 t.after(async()=>{abort.abort();await app.stop();});
 const send=async(path,data,seat)=>{
  const response=await fetch(root+path,{method:'POST',headers:{'Content-Type':'application/json',
   ...(seat?{Authorization:'Bearer '+seat.token}:{})},body:JSON.stringify(data),signal:AbortSignal.timeout(3500)});
  return {status:response.status,body:await response.json()};
 };
 async function seat(data){const r=await send('/room',data);assert.equal(r.status,201);return r.body;}
 function op(who,route,data){return send('/room/'+who.room+'/'+route,data,who);}
 async function stream(who){
  const res=await fetch(root+'/room/'+who.room+'/stream',{
   headers:{Authorization:'Bearer '+who.token},signal:AbortSignal.any([abort.signal,AbortSignal.timeout(9000)])});
  assert.equal(res.status,200);
  const dec=new TextDecoder(),reader=res.body.getReader();
  let q='';
  return async predicate=>{
   for(;;){
    let i=q.indexOf('\n\n');
    if(i<0){const {value,done}=await reader.read();assert.equal(done,false);q+=dec.decode(value,{stream:true});continue;}
    const record=q.slice(0,i);q=q.slice(i+2);
    if(!record.startsWith('event: snapshot\ndata: '))continue;
    const frame=JSON.parse(record.slice('event: snapshot\ndata: '.length));
    if(predicate(frame))return frame;
   }
  };
 }
 const host=await seat({mode:'timed',roomAccess:'password',roomPassword:'Room61'});
 assert.deepEqual(await op(host,'ready',{round:0,ready:true}),{status:409,body:{error:'stream_required'}});
 const hostFrames=await stream(host);
 assert.deepEqual(await op(host,'ready',{round:1,ready:true}),{status:409,body:{error:'ready_unavailable'}});
 assert.equal((await op(host,'ready',{round:0,ready:true})).status,200);
 await hostFrames(f=>f.round.lobby?.ready.includes(host.id));
 assert.equal((await op(host,'start-round',{})).status,200);
 const listing=await (await fetch(root+'/rooms')).json();
 assert.equal(listing.rooms[0].canQueueNext,true);
 assert.deepEqual(await send('/room',{code:host.room,roomPassword:'Room61'}),
  {status:409,body:{error:'round_in_progress'}});
 assert.deepEqual(await send('/room',{code:host.room,nextRound:true,roomPassword:'Wrong6'}),
  {status:403,body:{error:'room_password_required'}});
 const late=await seat({code:host.room,nextRound:true,roomPassword:'Room61'});
 const lateFrames=await stream(late);
 assert.equal((await (await fetch(root+'/rooms')).json()).rooms[0].canQueueNext,undefined);
 const queued=await lateFrames(f=>f.round.lobby?.queued.includes(late.id));
 assert.equal(queued.players.find(p=>p.id===late.id).alive,false);
 assert.equal(queued.round.lobby.ready.length,0);
 assert.deepEqual(await op(late,'input',{angle:0,boost:true,seq:1}),{status:409,body:{error:'round_action_unavailable'}});
 const old=await hostFrames(f=>f.round.phase==='finished'&&f.round.number===1);
 assert.deepEqual(old.round.ranking.map(p=>p.id),[host.id]);
 assert.equal((await op(host,'start-round',{})).status,200); // readiness is informational
 const current=await lateFrames(f=>f.round.phase==='active'&&f.round.number===2);
 assert.equal(current.players.find(p=>p.id===late.id).alive,true);
 assert.ok(!current.round.lobby?.queued.includes(late.id));
 const final=await hostFrames(f=>f.round.phase==='finished'&&f.round.number===2);
 assert.deepEqual(new Set(final.round.ranking.map(p=>p.id)),new Set([host.id,late.id]));
});
