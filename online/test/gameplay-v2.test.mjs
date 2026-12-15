import test from 'node:test';
import assert from 'node:assert/strict';
import {makeRoom,addPlayer,addQuickBot,respawn,step,snapshot,V2,v2Speed} from '../game.mjs';
import {createRound,startRound} from '../round.mjs';
import {BOOST_MULTIPLIER,BASE_SPEED} from '../public/motion.js';
const STEP=BASE_SPEED/25;

const v2Room=(opts={})=>{const room=makeRoom('VTWOAB',opts.arena??'night',opts.training??false);room.rulesV2=true;return room;};
const place=(p,x,y,heading,score=0)=>Object.assign(p,{x,y,heading,turn:heading,spin:0,shield:0,score,alive:true,travel:0,
  body:Array.from({length:12+Math.min(V2.maxGrowth,score*3)},(_,i)=>({x:x-Math.cos(heading)*i*6,y:y-Math.sin(heading)*i*6}))});

test('без флага v2 снимок и правила прежние',()=>{
  const room=makeRoom('VONEAB','night');
  const p=addPlayer(room,'A');
  step(room);
  const s=snapshot(room);
  assert.equal(s.rules,undefined);
  assert.equal(Object.hasOwn(s.players[0],'kills'),false);
  assert.equal(Object.hasOwn(p,'kills'),false,'старые объекты не получают новых полей');
});

test('рывок тратит массу и роняет еду, без массы рывка нет',()=>{
  const room=v2Room();const p=addPlayer(room,'A');
  place(p,300,300,0,10);p.boost=true;
  const food=room.food.length;
  for(let i=0;i<25;i++)assert.equal(v2Speed(room,p,1/25),BOOST_MULTIPLIER);
  assert.equal(p.score,5,'−1 каждые 5 тиков');
  assert.equal(room.food.length,food+5,'еда падает из хвоста');
  p.score=0;
  assert.equal(v2Speed(room,p,1/25),1,'пустая змея не ускоряется');
  p.speedMs=1000;
  assert.equal(v2Speed(room,p,1/25),BOOST_MULTIPLIER,'бонус скорости — бесплатный рывок');
  assert.equal(p.score,0);
});

test('погибшая змея рассыпается едой, в ленте — причина',()=>{
  const room=v2Room();const p=addPlayer(room,'Стенка');
  place(p,8.5,300,Math.PI,30);
  const before=room.food.length;
  step(room);
  assert.equal(p.alive,false);
  assert.ok(room.food.length>=before+30,`еды ${room.food.length}, было ${before}`);
  const s=snapshot(room);
  assert.equal(s.rules,'v2');
  assert.deepEqual(s.feed.map(e=>[e.victim,e.cause]),[['Стенка','wall']]);
});

test('убийство засчитывается тому, в чьё тело врезались',()=>{
  const room=v2Room();
  const q=addPlayer(room,'Охотник'),p=addPlayer(room,'Жертва');
  place(q,560,300,0,30);
  place(p,440,336,-Math.PI/2,2);
  for(let i=0;i<40&&p.alive;i++)step(room);
  assert.equal(p.alive,false,'жертва врезалась в тело');
  assert.equal(q.alive,true);
  assert.equal(q.kills,1);
  const s=snapshot(room);
  assert.equal(s.players.find(x=>x.id===q.id).kills,1);
  assert.deepEqual(s.feed.at(-1),{tick:s.feed.at(-1).tick,victim:'Жертва',victimId:p.id,killer:'Охотник',killerId:q.id,cause:'snake'});
});

test('длина растёт дальше прежних 108 сегментов',()=>{
  const room=v2Room();const p=addPlayer(room,'A');
  place(p,100,350,0,60);
  p.body=Array.from({length:300},(_,i)=>({x:100-i*0.5,y:350}));
  step(room);
  assert.equal(p.body.length,12+V2.maxGrowth);
  assert.ok(p.body.length>108);
});

test('бесконечная арена: боты добирают состав и возрождаются, появляются бонусы',()=>{
  const room=v2Room();addPlayer(room,'Игрок');
  step(room);
  assert.equal(room.bots.size,V2.botTarget-1);
  for(let i=0;i<V2.botRespawnTicks+2;i++)step(room);
  assert.ok([...room.bots.values()].some(b=>b.alive),'боты вышли на поле');
  while(room.tick%V2.pickupEveryTicks!==0)step(room);
  const s=snapshot(room);
  assert.ok(s.bonuses?.length>=1,'на поле есть бонус');
  assert.ok(['magnet','speed','double'].includes(s.bonuses[0].kind));
  assert.ok(s.players.some(x=>x.bot&&typeof x.kills==='number'));
});

test('бонус: двойная еда и магнит подбираются головой',()=>{
  const room=v2Room();const p=addPlayer(room,'A');
  place(p,300,300,0,0);
  room.pickups=[{kind:'double',x:300+STEP,y:300},{kind:'magnet',x:600,y:600}];
  step(room);
  assert.ok(p.doubleMs>0);
  assert.equal(room.pickups.length,1);
  room.food.length=0;room.food.push({id:999,x:p.x+Math.cos(p.heading)*STEP,y:p.y});
  const score=p.score;
  step(room);
  assert.equal(p.score,score+2,'двойная еда');
});

test('в тренировке и раундах ботов не добирает, новый раунд обнуляет убийства и ленту',()=>{
  const room=v2Room();room.quick=true;room.round=createRound({seconds:2,countdown:0.04});
  const p=addPlayer(room,'A');p.alive=false;p.streams.add({});
  addQuickBot(room);
  p.kills=3;room.feed=[{tick:1,victim:'x',cause:'wall'}];
  assert.equal(startRound(room,p,42),'ok');
  assert.equal(p.kills,0);
  assert.deepEqual(room.feed,[]);
  step(room);
  assert.equal(room.bots.size,1,'бот быстрого матча один, арена не добирает');
  const training=v2Room({training:true});
  training.round=createRound();
  step(training);
  assert.equal(training.bots.size,2);
});

test('compact V3 keeps public bonuses and safely falls back for full-sized public snapshots',async()=>{
 const {COMPACT_SNAPSHOT_V3,decodeSnapshot,encodeSnapshot}=await import('../public/snapshot-wire-v3.js');
 const room=v2Room({arena:'ice'}),p=addPlayer(room,'Пилот');
 place(p,950,300,0,20);
 room.pickups=[{kind:'speed',x:200,y:200}];p.speedMs=3000;
 room.feed=[{tick:13,victim:'Игрок',victimId:'fixture',cause:'wall'}];
 const small=snapshot(room);
 assert.equal(small.rules,'v2');
 assert.equal(small.players[0].speedMs,3000);
 assert.deepEqual(small.bonuses,[{kind:'speed',x:200,y:200}]);
 assert.equal(small.feed[0].victim,'Игрок');
 const encoded=encodeSnapshot(small,COMPACT_SNAPSHOT_V3);
 assert.equal(encoded.wire,COMPACT_SNAPSHOT_V3);
 assert.deepEqual(decodeSnapshot(encoded),small);
 place(p,950,300,0,48);
 const long=snapshot(room);
 assert.equal(long.players[0].body.length,156);
 assert.strictEqual(encodeSnapshot(long,COMPACT_SNAPSHOT_V3),long);
 place(p,950,300,0,20);
 room.food=Array.from({length:V2.foodCap},(_,id)=>({id:id+1,x:50+id,y:80}));
 const dense=snapshot(room);
 assert.equal(dense.food.length,220);
 assert.strictEqual(encodeSnapshot(dense,COMPACT_SNAPSHOT_V3),dense);
});

test('shared Endless pickups use distance, not seat order, and ignore same-tick deaths',()=>{
 const timers={speed:'speedMs',magnet:'magnetMs',double:'doubleMs'};
 for(const arena of ['night','ice'])for(const [kind,timer] of Object.entries(timers)){
  for(const [order,collision] of [[['far','near'],false],[['near','far'],false],[['near','far','crash'],true]]){
   const room=v2Room({arena}),players={};
   room.tick=1;room.food=[];room.random=()=>.75;
   for(const name of order){
    const y={far:334,near:353,crash:357}[name];
    const p=players[name]=addPlayer(room,name);place(p,500-STEP,y,0);
   }
   room.pickups=[{kind,x:500,y:350}];
   step(room);
   const winner=collision?'far':'near';
   assert.equal(players.near.alive,!collision);
   assert.equal(players.far.alive,true);
   if(collision)assert.equal(players.crash.alive,false);
   assert.deepEqual(order.filter(name=>players[name][timer]>0),[winner],`${arena} ${kind} ${order}`);
   assert.equal(players[winner][timer],V2[timer]);
   assert.equal(room.pickups.length,0);
  }
 }
});

test('exact ties leave a shared bonus in place and no snake receives two in one tick',()=>{
 const tied=v2Room();tied.tick=1;tied.food=[];tied.random=()=>.75;
 const upper=addPlayer(tied,'A'),lower=addPlayer(tied,'B');
 place(upper,500-STEP,334,0);place(lower,500-STEP,366,0);
 tied.pickups=[{kind:'speed',x:500,y:350}];
 step(tied);
 assert.equal(upper.speedMs+lower.speedMs,0);
 assert.equal(tied.pickups.length,1);
 place(upper,500-STEP,347,0);place(lower,500-STEP,366,0);
 step(tied);
 assert.equal(upper.speedMs,V2.speedMs);
 assert.equal(lower.speedMs,0);
 const solo=v2Room();solo.tick=1;solo.random=()=>.75;
 const p=addPlayer(solo,'One');
 place(p,500-STEP,350,0);p.shield=1200;
 solo.pickups=[{kind:'double',x:500,y:350},{kind:'magnet',x:500,y:350}];
 step(solo);
 assert.equal(p.doubleMs,V2.doubleMs);
 assert.equal(p.magnetMs,0);
 assert.deepEqual(solo.pickups.map(k=>k.kind),['magnet']);
});

test('new pickups act from the following tick and never apply to timed, Quick, or training',()=>{
 const room=v2Room();room.tick=1;room.random=()=>.75;
 const p=addPlayer(room,'Free');place(p,500-STEP,350,0);p.shield=1200;
 room.food=[{x:500,y:350,id:999}];room.pickups=[{kind:'double',x:500,y:350}];
 step(room);
 assert.equal(p.score,1);
 assert.equal(p.doubleMs,V2.doubleMs);
 room.food=[{x:p.x+STEP,y:p.y,id:1000}];
 step(room);
 assert.equal(p.score,3);
 for(const kind of ['timed','quick','training']){
  const arena=v2Room({training:kind==='training'});
  const snake=addPlayer(arena,'Excluded');
  place(snake,500-STEP,350,0);snake.shield=1200;
  arena.quick=kind==='quick';arena.round=createRound();
  arena.pickups=[{kind:'double',x:500,y:350}]; arena.food=[];
  step(arena);
  assert.equal(snake.doubleMs,0);
  assert.equal(arena.pickups.length,1);
 }
});

test('Endless entrants and respawns reject pickup overlap; exhausted entrants still stream',()=>{
 const room=v2Room();room.random=()=>.5;
 room.pickups=[{kind:'speed',x:512,y:352}];
 const p=addPlayer(room,'Blocked');
 assert.equal(p.alive,false);assert.equal(p.spawnPending,true);
 assert.deepEqual(snapshot(room).players[0].body,[]);
 assert.equal(snapshot(room).players[0].spawnPending,true);
 assert.equal(respawn(room,p),false);
 assert.equal(snapshot(room).players[0].spawnPending,true);
 room.random=()=>.8;
 assert.equal(respawn(room,p),true);
 assert.equal(snapshot(room).players[0].spawnPending,undefined);
 assert.ok(Math.hypot(p.x-512,p.y-352)>=V2.pickupClearance);
 step(room);
 assert.equal(p.speedMs,0);
 const old=makeRoom('LEGACY','night');
 old.random=()=>.5;old.pickups=[{kind:'speed',x:512,y:352}];
 assert.equal(addPlayer(old,'Legacy').alive,true);
 const timed=v2Room();timed.round=createRound();
 timed.random=()=>.5;timed.pickups=[{kind:'speed',x:512,y:352}];
 assert.equal(addPlayer(timed,'Timed').alive,true);
});

test('bots cannot respawn on shared bonuses, and a crowded entry snapshots as waiting',()=>{
 const room=v2Room();room.random=()=>.5;
 const occupant=addPlayer(room,'Occupant');place(occupant,700,400,0);
 room.pickups=[{kind:'speed',x:512,y:352}]; room.tick=1;
 step(room);
 assert.ok(room.bots.size>0);
 assert.ok([...room.bots.values()].every(p=>!p.alive));
 place(occupant,512,352,0);
 room.pickups=[];
 const guest=addPlayer(room,'Guest');
 assert.equal(guest.alive,false);
 const row=snapshot(room).players.find(p=>p.id===guest.id);
 assert.equal(row.spawnPending,true);assert.equal(row.score,0);assert.deepEqual(row.body,[]);
});

test('scheduled Endless pickup avoids live heads and existing pickups, without forcing a bad spot',()=>{
 const room=v2Room();const players=Array.from({length:6},(_,i)=>addPlayer(room,'Six '+i));
 for(let i=0;i<players.length;i++){
  const p=players[i];
  place(p,i===0?512-STEP:200, i===0?352:110+i*70,0);
  p.shield=1200;
 }
 room.tick=199;room.food=[];
 room.pickups=[{kind:'magnet',x:286,y:352}];
 const sequence=[.99,.5,.5,.25,.5,.82,.7];
 room.random=()=>sequence.shift()??.82;
 // Keep pellet refill from consuming the RNG coordinates intended for pickups.
 room.food=Array.from({length:35},(_,i)=>({id:i+100,x:50,y:50}));
 step(room);
 assert.equal(room.pickups.length,2);
 const [first,second]=room.pickups;
 assert.equal(second.kind,'double');
 assert.ok(Math.hypot(second.x-first.x,second.y-first.y)>=V2.pickupClearance);
 assert.ok(players.every(p=>Math.hypot(second.x-p.x,second.y-p.y)>=V2.pickupClearance));
 assert.ok(second.x>790);
 room.tick=399;room.pickups=[first];room.random=()=>.5;
 place(players[0],512-STEP,352,0);
 step(room);
 assert.deepEqual(room.pickups,[first]);
});

test('Endless spawn reserves space for the tail as well as the head',()=>{
 for(const arena of ['night','ice']){
  const room=v2Room({arena}),host=addPlayer(room,'Сосед');
  place(host,445,352,0);
  room.random=()=>.5;
  const p=addPlayer(room,'Новичок');
  // Head candidate 512 is 67 from the neighbor, but its tail ends at 446.
  assert.equal(p.alive,false);assert.equal(p.spawnPending,true);
  assert.equal(respawn(room,p),false);
  room.random=()=>.8;
  assert.equal(respawn(room,p),true);
  assert.ok(p.body.every(b=>host.body.every(h=>Math.hypot(b.x-h.x,b.y-h.y)>=18)));
 }
 const classic=makeRoom('CLSCAB'),host=addPlayer(classic,'Сосед');
 place(host,445,352,0);classic.random=()=>.5;
 const old=addPlayer(classic,'Новичок');
 assert.equal(old.alive,true);assert.equal(old.body.at(-1).x,446);
});
