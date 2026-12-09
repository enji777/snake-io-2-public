import test from 'node:test';
import assert from 'node:assert/strict';
import {makeRoom,addPlayer,addQuickBot,step,snapshot,V2,v2Speed} from '../game.mjs';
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
