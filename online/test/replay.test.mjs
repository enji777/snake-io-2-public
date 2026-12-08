import test from 'node:test';
import assert from 'node:assert/strict';
import {addPlayer,applyInput,makeRoom,snapshot,step} from '../game.mjs';
import {createRound,startRound,tickRound,roundView,TICK_MS} from '../round.mjs';

const actions=new Map([
 [5,[['input','A',1,1,true],['input','B',1,2.4,false]]],
 [6,[['disconnect','A']]],
 [12,[['input','B',2,-1.7,true]]],
 [61,[['connect','A'],['input','A',2,1.3,false]]],
 [77,[['input','A',3,2.8,true],['input','B',3,2.2,false]]],
]);
function match(arena,seed,{absoluteTick=0,interleave=false}={}){
 const room=makeRoom('REPLAY',arena,true),noise=makeRoom('SECOND',arena,true);
 room.round=createRound({seconds:4,countdown:.16});
 noise.round=createRound({seconds:4,countdown:.16});
 room.tick=absoluteTick;noise.tick=56;
 for(const id of ['A','B']){
   const p=addPlayer(room,id);room.players.delete(p.id);p.id=id;room.players.set(id,p);p.streams.add(id);
 }
 const n=addPlayer(noise,'Other');n.streams.add('test transport');
 assert.equal(startRound(room,room.players.get('A'),seed),'ok');
 assert.equal(startRound(noise,n,777),'ok');
 const origin=room.tick;
 const capture=()=>{const {tick,...frame}=snapshot(room);return {...frame,tick:tick-origin,round:roundView(room),foodIds:room.food.map(v=>v.id)};};
 const states=[capture()];
 let relative=0;
 while(room.round.phase!=='finished'){
   const now=10000+(++relative)*TICK_MS;
   if(interleave)for(let i=0;i<3;i++)tickRound(noise,()=>step(noise,1/25,now));
   for(const [kind,id,seq,angle,boost] of actions.get(relative)??[]){
     const p=room.players.get(id);
     if(kind==='disconnect'){p.streams.clear();p.seen=now;p.boost=false;}
     else if(kind==='connect'){p.streams.add(id);p.seen=now;}
     else {assert.equal(room.round.phase,'active');assert.equal(applyInput(p,{seq,angle,boost},now),'ok');}
   }
   tickRound(room,()=>step(room,1/25,now));
   states.push(capture());
   assert.ok(relative<120);
 }
 assert.ok(room.tick>absoluteTick);
 return states;
}

for(const arena of ['night','ice'])test('seeded timed replay on '+arena+' reproduces controls, outage, bots and ranks',()=>{
 const replay=match(arena,31215),interleaved=match(arena,31215,{absoluteTick:67,interleave:true});
 assert.deepEqual(interleaved,replay);
 assert.notDeepEqual(match(arena,31216)[0].food,replay[0].food);
 assert.equal(replay.at(-1).round.phase,'finished');
 assert.ok(replay.some(s=>s.players.find(p=>p.id==='A').boost));
 assert.ok(replay.at(-1).round.ranking.some(p=>p.bot));
});
test('a same-seed rematch on the same room restarts food, spawn and bot cadence without resetting wire ticks',()=>{
 const room=makeRoom('REPLAY','ice',true);
 room.round=createRound({seconds:.72,countdown:.16});
 const p=addPlayer(room,'Player');p.streams.add('test transport');
 const run=seed=>{
   assert.equal(startRound(room,p,seed),'ok');
   const start=room.tick;
   const frames=[];
   while(room.round.phase!=='finished'){
     tickRound(room,()=>step(room,1/25,10000+room.tick*TICK_MS));
     const f=snapshot(room),{number,...round}=roundView(room);
     frames.push({...f,tick:f.tick-start,round});
   }
   return {start,end:room.tick,frames};
 };
 const original=run(418),rematch=run(418);
 assert.equal(rematch.start,original.end);
 assert.ok(rematch.end>original.end);
 assert.deepEqual(rematch.frames,original.frames);
});

test('a cosmetic skin changes presentation but not authoritative simulation',()=>{
 const make=(color,skin)=>{
  const room=makeRoom('SKIN22','ice'),p=addPlayer(room,'Проверка');
  room.players.delete(p.id);p.id='human';room.players.set(p.id,p);
  Object.assign(p,{color,skin});p.streams.add(1);
  room.round=createRound({seconds:1,countdown:.04});
  assert.equal(startRound(room,p,12345),'ok');
  return {room,p};
 };
 const a=make('#7df0b6',undefined),b=make('#55f3a5','mint');
 const normalized=r=>{
  const s=snapshot(r);
  return {...s,players:s.players.map(({skin,color,...p})=>p),round:roundView(r)};
 };
 for(let i=0;i<31;i++){
  for(const {room,p} of [a,b]){
   if(room.round.phase==='active')applyInput(p,{seq:i+1,angle:0,boost:i%4===0},1000+i*40);
   tickRound(room,()=>step(room,1/25,1000+i*40));
  }
  assert.deepEqual(normalized(a.room),normalized(b.room));
 }
});
