#!/usr/bin/env node
// Набор 4: «геймплей v2» как у лучших змеек — включается флагом комнаты room.rulesV2.
//  - рывок тратит массу (−1 каждые 0,2 с) и роняет еду из хвоста; без массы рывка нет;
//  - погибшая змея рассыпается едой по всему телу (масса сохраняется);
//  - предел длины 156 сегментов вместо 108;
//  - кто кого убил: счётчик убийств и лента событий в снимке;
//  - свободная арена → бесконечная: боты добирают до 6 змей и возрождаются, на поле бонусы
//    (магнит, скорость, двойная еда).
// Без флага всё работает побайтно как раньше. Большая тренировка не затрагивается.
// Требует набора 1. Запуск из корня репозитория:  node tools/apply-upgrade-4.mjs
import {readFileSync,writeFileSync,existsSync} from 'node:fs';

const requires=[
  ['online/game.mjs','export function addQuickBot('],
  ['online/server.mjs','quickBotFillMs=0,'],
  ['server.mjs','quickBotFillMs:config.quickBotFillMs??(leaderboardEnabled?15000:0),'],
];

const V2_BLOCK=`// snake-upgrade-4: gameplay v2. Active only when room.rulesV2===true (never on wide training).
export const V2=Object.freeze({maxGrowth:144,boostCostTicks:5,dropPerScore:1,minDrop:3,foodCap:220,
feedSize:6,feedTicks:250,botTarget:6,maxBots:5,botRespawnTicks:75,
pickupEveryTicks:200,maxPickups:2,pickupRadius:20,magnetMs:6000,speedMs:3000,doubleMs:8000,magnetRadius:145,magnetSpeed:260});
const v2Names=['Иней','Вихрь','Искра','Комета','Тень'];
const v2Colors=['#f9d883','#deaaff','#ff916a','#58dcff','#c6ff4d'];
const v2Kinds=['magnet','speed','double'];
function v2Timers(p){p.magnetMs??=0;p.speedMs??=0;p.doubleMs??=0;p.kills??=0;}
// Speed multiplier for this tick. Boost spends mass and drops it behind the tail.
export function v2Speed(room,p,dt){
v2Timers(p);
if(p.speedMs>0)return BOOST_MULTIPLIER;
if(!p.boost||p.score<1){p.boostTicks=0;return 1;}
p.boostTicks=(p.boostTicks??0)+1;
if(p.boostTicks%V2.boostCostTicks===0){
p.score--;
const tail=p.body[p.body.length-1],w=worldFor(room);
if(tail&&room.food.length<V2.foodCap)addFood(room,bound(tail.x,18,w.width-18),bound(tail.y,18,w.height-18));
}
return BOOST_MULTIPLIER;
}
function v2AfterMove(room,p,dt){
v2Timers(p);
const ms=dt*1000;
if(p.magnetMs>0)p.magnetMs=Math.max(0,p.magnetMs-ms);
if(p.speedMs>0)p.speedMs=Math.max(0,p.speedMs-ms);
if(p.doubleMs>0)p.doubleMs=Math.max(0,p.doubleMs-ms);
if(room.pickups?.length){
const i=room.pickups.findIndex(k=>d2(k,p)<=V2.pickupRadius**2);
if(i>=0){
const [k]=room.pickups.splice(i,1);
if(k.kind==='magnet')p.magnetMs=V2.magnetMs;else if(k.kind==='speed')p.speedMs=V2.speedMs;else p.doubleMs=V2.doubleMs;
}
}
if(p.magnetMs>0)for(const f of room.food){
const dx=p.x-f.x,dy=p.y-f.y,s=dx*dx+dy*dy;
if(s===0||s>V2.magnetRadius**2)continue;
const r=Math.min(1,V2.magnetSpeed*dt/Math.sqrt(s));f.x+=dx*r;f.y+=dy*r;
}
}
// The whole body becomes food (about one pellet per point of mass) and the killer is credited.
function v2Death(room,p,reason){
const w=worldFor(room),body=p.body;
const drops=Math.max(V2.minDrop,Math.round(p.score*V2.dropPerScore));
for(let k=0;k<drops&&body.length&&room.food.length<V2.foodCap;k++){
const b=body[Math.min(body.length-1,Math.floor((k+0.5)*body.length/drops))];
addFood(room,bound(b.x+rand(room,-5,5),18,w.width-18),bound(b.y+rand(room,-5,5),18,w.height-18));
}
const killer=p.killedBy?snakes(room).find(q=>q.id===p.killedBy&&q!==p):null;
if(killer){v2Timers(killer);killer.kills++;}
if(reason==='wall'||reason==='snake'){
room.feed??=[];
room.feed.push({tick:room.tick,victim:p.nick,...(killer?{killer:killer.nick}:{}),cause:killer?'snake':reason==='wall'?'wall':'head'});
if(room.feed.length>V2.feedSize)room.feed.shift();
}
p.killedBy=null;p.magnetMs=0;p.speedMs=0;p.doubleMs=0;p.boostTicks=0;
}
// Endless arena (no round, not training): bots fill up to 6 snakes, respawn, bonuses spawn.
function v2Tick(room){
if(room.feed?.length&&room.tick-room.feed[0].tick>V2.feedTicks)room.feed.shift();
if(room.round||room.training)return;
const humans=room.players.size;
const want=humans?Math.max(0,Math.min(V2.maxBots,V2.botTarget-humans)):0;
for(let i=1;room.bots.size<want&&i<=V2.maxBots;i++){
const id='bot-'+i;
if(room.bots.has(id))continue;
room.bots.set(id,{id,nick:v2Names[i-1],bot:true,alive:false,color:v2Colors[i-1],seq:0,score:0,x:0,y:0,heading:0,turn:0,
spin:0,boost:false,shield:0,bodySerial:0,body:[],deadAt:room.tick-V2.botRespawnTicks});
}
for(const bot of [...room.bots.values()].reverse()){
if(room.bots.size<=want)break;
if(!bot.alive)room.bots.delete(bot.id);
}
for(const bot of room.bots.values()){
if(bot.alive){bot.deadAt=null;continue;}
bot.deadAt??=room.tick;
if(room.tick-bot.deadAt>=V2.botRespawnTicks&&respawn(room,bot))bot.deadAt=null;
}
room.pickups??=[];
if(humans&&room.pickups.length<V2.maxPickups&&room.tick%V2.pickupEveryTicks===0){
const w=worldFor(room);
room.pickups.push({kind:v2Kinds[Math.floor(room.random()*v2Kinds.length)],x:rand(room,60,w.width-60),y:rand(room,60,w.height-60)});
}
}
function v2Snapshot(room,base){
const byId=new Map(snakes(room).map(p=>[p.id,p]));
return {...base,rules:'v2',
players:base.players.map(row=>{
const p=byId.get(row.id);v2Timers(p);
return {...row,kills:p.kills,
...(p.alive&&p.magnetMs>0?{magnetMs:Math.ceil(p.magnetMs)}:{}),
...(p.alive&&p.speedMs>0?{speedMs:Math.ceil(p.speedMs)}:{}),
...(p.alive&&p.doubleMs>0?{doubleMs:Math.ceil(p.doubleMs)}:{})};
}),
...(room.feed?.length?{feed:room.feed.map(e=>({...e}))}:{}),
...(room.pickups?.length?{bonuses:room.pickups.map(k=>({kind:k.kind,x:rounded(k.x),y:rounded(k.y)}))}:{})};
}
`;

const edits=[
  // ---- online/game.mjs
  {file:'online/game.mjs',done:'snake-upgrade-4: gameplay v2',insert:'before',
    anchor:'export function step(room,dt=1/25,now=Date.now()){',text:V2_BLOCK},
  {file:'online/game.mjs',done:'room.rulesV2?v2Speed(room,p,dt)',insert:'replace',
    anchor:'const move=BASE_SPEED*(p.boost?BOOST_MULTIPLIER:1)*dt;',
    text:'const move=BASE_SPEED*(room.rulesV2?v2Speed(room,p,dt):(p.boost?BOOST_MULTIPLIER:1))*dt;'},
  {file:'online/game.mjs',done:'if(room.rulesV2)v2AfterMove(room,p,dt);',insert:'before',
    anchor:'if(trainingMagnet)applyMagnet(room,trainingMagnet,p,dt);',
    text:'if(room.rulesV2)v2AfterMove(room,p,dt);\n'},
  {file:'online/game.mjs',done:'p.score+=room.rulesV2&&p.doubleMs>0?2:1;',insert:'replace',
    anchor:'if(idx>=0){room.food.splice(idx,1);p.score++;}',
    text:'if(idx>=0){room.food.splice(idx,1);p.score+=room.rulesV2&&p.doubleMs>0?2:1;}'},
  {file:'online/game.mjs',done:'room.rulesV2?V2.maxGrowth:96',insert:'replace',
    anchor:'p.body.length=Math.min(p.body.length,12+Math.min(96,p.score*3));',
    text:'p.body.length=Math.min(p.body.length,12+Math.min(room.rulesV2?V2.maxGrowth:96,p.score*3));'},
  {file:'online/game.mjs',done:'if(room.rulesV2)p.killedBy=q.id;',insert:'replace',
    anchor:'if(q.body.slice(3).some(b=>d2(p,b)<(radius*1.38)**2)){dead.add(p);break;}',
    text:'if(q.body.slice(3).some(b=>d2(p,b)<(radius*1.38)**2)){dead.add(p);if(room.rulesV2)p.killedBy=q.id;break;}'},
  {file:'online/game.mjs',done:'if(room.rulesV2){v2Death(room,p,reason);return;}',insert:'before',
    anchor:'for(let i=3;i<p.body.length;i+=7){',
    text:'if(room.rulesV2){v2Death(room,p,reason);return;}\n'},
  {file:'online/game.mjs',done:'if(room.rulesV2)v2Tick(room);',insert:'replace',
    anchor:'while(room.food.length<foodTarget(room))addFood(room);',
    text:'while(room.food.length<foodTarget(room))addFood(room);\nif(room.rulesV2)v2Tick(room);'},
  {file:'online/game.mjs',done:'function baseSnapshot(room){',insert:'replace',
    anchor:'export function snapshot(room){',
    text:'export function snapshot(room){\nreturn room.rulesV2?v2Snapshot(room,baseSnapshot(room)):baseSnapshot(room);\n}\nfunction baseSnapshot(room){'},
  {file:'online/game.mjs',done:'kills:0,killedBy:null',insert:'replace',
    anchor:'travel:0,bodySerial:0});',
    text:'travel:0,bodySerial:0,...(room.rulesV2?{kills:0,killedBy:null,boostTicks:0,magnetMs:0,speedMs:0,doubleMs:0}:{})});'},
  // ---- online/round.mjs: a new round starts with zero kills, empty feed and no pickups
  {file:'online/round.mjs',done:"'bodySerial','kills'",insert:'replace',
    anchor:"const simulationFields=['x','y','heading','turn','spin','boost','score','alive','defeat','shield','body','travel','bodySerial'];",
    text:"const simulationFields=['x','y','heading','turn','spin','boost','score','alive','defeat','shield','body','travel','bodySerial','kills','killedBy','boostTicks','magnetMs','speedMs','doubleMs'];"},
  {file:'online/round.mjs',done:'if(room.rulesV2){room.feed=[];room.pickups=[];',insert:'replace',
    anchor:'room.random=trial.random;room.food=trial.food;room.foodSerial=trial.foodSerial;',
    text:'room.random=trial.random;room.food=trial.food;room.foodSerial=trial.foodSerial;\nif(room.rulesV2){room.feed=[];room.pickups=[];}'},
  // ---- online/server.mjs: option and room flag
  {file:'online/server.mjs',done:'gameplayV2=false,',insert:'replace',
    anchor:'quickBotFillMs=0,',text:'quickBotFillMs=0,gameplayV2=false,'},
  {file:'online/server.mjs',done:'if(gameplayV2&&!wide)room.rulesV2=true;',insert:'replace',
    anchor:"room=makeRoom(newCode(rooms),arena,data.mode==='training',wide);",
    text:"room=makeRoom(newCode(rooms),arena,data.mode==='training',wide);\nif(gameplayV2&&!wide)room.rulesV2=true;"},
  // ---- server.mjs: unified default (env SNAKE_GAMEPLAY_V2=1 turns it on locally)
  {file:'server.mjs',done:'gameplayV2,roundOptions:config.roundOptions',insert:'replace',
    anchor:'quickBotFillMs:config.quickBotFillMs??(leaderboardEnabled?15000:0),',
    text:"quickBotFillMs:config.quickBotFillMs??(leaderboardEnabled?15000:0),gameplayV2:config.gameplayV2??process.env.SNAKE_GAMEPLAY_V2==='1',"},
];

const cache=new Map();
const read=file=>{
  if(!cache.has(file)){
    if(!existsSync(file))throw new Error(`Нет файла ${file}. Запусти скрипт из корня репозитория.`);
    cache.set(file,readFileSync(file,'utf8'));
  }
  return cache.get(file);
};
const count=(s,a)=>s.split(a).length-1;
const problems=[],skipped=[],plan=[];
for(const [file,marker] of requires){
  try{if(!read(file).includes(marker))problems.push(`${file}: нет правок набора 1 — сначала node tools/apply-upgrade.mjs`);}
  catch(error){problems.push(error.message);}
}
for(const e of edits){
  let src;
  try{src=read(e.file);}catch(error){problems.push(error.message);continue;}
  if(src.includes(e.done)){skipped.push(`${e.file}: уже применено`);continue;}
  if(count(src,e.anchor)!==1){problems.push(`${e.file}: якорь найден ${count(src,e.anchor)} раз(а), ожидался 1 → ${e.anchor.slice(0,70)}…`);continue;}
  plan.push(e);
}
if(problems.length){
  console.error('Ничего не изменено. Проблемы:');
  for(const p of problems)console.error(' - '+p);
  process.exit(1);
}
for(const e of plan){
  const src=cache.get(e.file);
  cache.set(e.file,e.insert==='replace'?src.replace(e.anchor,()=>e.text):src.replace(e.anchor,()=>e.text+e.anchor));
}
const touched=new Set(plan.map(e=>e.file));
for(const file of touched)writeFileSync(file,cache.get(file));
console.log(`Готово: применено правок ${plan.length}, файлов изменено ${touched.size}.`);
for(const s of skipped)console.log(' · '+s);
console.log('Дальше: npm test. Включить локально: SNAKE_GAMEPLAY_V2=1 npm start');
