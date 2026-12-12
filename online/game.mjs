import {randomBytes} from 'node:crypto';
import {steer,BASE_SPEED,BOOST_MULTIPLIER} from './public/motion.js';
import {botTurn} from './bots.mjs';
export const world=Object.freeze({width:1024,height:704});
const wideWorld=Object.freeze({width:1536,height:1056});
export const worldFor=room=>room.wideTraining===true?wideWorld:world;
const foodTarget=room=>room.wideTraining===true?79:35;
const radius=8;
const spawnBodySize=12,spawnSpacing=6;
const magnet={durationMs:6000,pickupDistance:96,pickupRadius:20,attractRadius:145,speed:260};
const bodyShield={pickupDistance:205,pickupRadius:20,graceMs:240,brokenMs:360};
const portals={entryDistance:315,triggerRadius:20,wallPadding:18,clearance:20,cooldownMs:800};
const rand=(room,a,b)=>a+room.random()*(b-a);
const bound=(n,a,b)=>Math.max(a,Math.min(n,b));
const d2=(a,b)=>(a.x-b.x)**2+(a.y-b.y)**2;
function addFood(room,x=rand(room,25,worldFor(room).width-25),y=rand(room,25,worldFor(room).height-25)){
  room.food.push({id:++room.foodSerial,x,y});
}
export function makeRoom(code,arena='night',training=false,wideTraining=false){
  const room={code,arena,training,random:Math.random,foodSerial:0,players:new Map(),bots:new Map(),food:[],tick:0,touched:Date.now()};
  if(training&&wideTraining===true)room.wideTraining=true;
  const bounds=worldFor(room);
  if(training)for(let i=1;i<=2;i++){const id='bot-'+i;room.bots.set(id,{id,nick:i===1?'Иней':'Вихрь',bot:true,alive:false,color:i===1?'#f9d883':'#deaaff',seq:0,score:0,x:bounds.width/2,y:bounds.height/2,heading:0,turn:0,spin:0,boost:false,shield:0,bodySerial:0,body:[]});}
  resetFood(room);
  return room;
}
export const snakes=room=>room.bots?.size?[...room.players.values(),...room.bots.values()]:[...room.players.values()];
// Exact, internal opt-in. Ordinary rooms, arbitrary player properties and
// packets cannot request an exemption. Key by the original seat objects so
// a replaced seat never inherits an old membership.
const alliedCollisionRooms=new WeakMap();
export function setClanTeamCollisionExemptions(room,groups){
  if(room?.arena!=='night'||room.training!==false||room.wideTraining===true||
     room.bots?.size!==0||!(room.players instanceof Map)||room.players.size!==4||
     alliedCollisionRooms.has(room)||!Array.isArray(groups)||groups.length!==2)
    throw TypeError('invalid_clan_team_collision_setup');
  const sides=new Map();
  for(let side=0;side<2;side++){
    const seats=groups[side];
    if(!Array.isArray(seats)||seats.length!==2)throw TypeError('invalid_clan_team_collision_setup');
    for(const id of seats){
      const actor=typeof id==='string'?room.players.get(id):undefined;
      if(!actor||actor.bot||sides.has(actor))throw TypeError('invalid_clan_team_collision_setup');
      sides.set(actor,side);
    }
  }
  alliedCollisionRooms.set(room,sides);
}

// snake-upgrade-2026-12: a single labelled bot for a lone quick-match seeker.
// Bots never hold an account seat, so they cannot receive coins or history.
const quickBotNames=['Иней','Вихрь','Искра','Комета','Тень'];
export function addQuickBot(room){
if(!room?.quick||!(room.bots instanceof Map)||room.bots.size)return null;
const bounds=worldFor(room);
const id='bot-1';
const nick=quickBotNames[Math.floor(Math.random()*quickBotNames.length)];
const bot={id,nick,bot:true,alive:false,color:'#deaaff',seq:0,score:0,x:bounds.width/2,y:bounds.height/2,heading:0,turn:0,spin:0,boost:false,shield:0,bodySerial:0,body:[]};
room.bots.set(id,bot);room.quickBot=true;
return bot;
}
export function resetFood(room){room.food.length=0;room.foodSerial=0;for(let i=0;i<foodTarget(room);i++)addFood(room);}
export function addPlayer(room,nick,{deferSpawn=false}={}){
  const id=randomBytes(9).toString('base64url');
  const player={id,token:randomBytes(24).toString('base64url'),nick, color:['#7df0b6','#f6ac63','#84a9ff','#dd94ef','#f9e574'][room.players.size%5], streams:new Set(),seen:Date.now(),seq:0,inputAt:0,budget:24};
  room.players.set(id,player);
  if(deferSpawn||!respawn(room,player)){
    // A queued or initially blocked seat still needs a complete, renderable
    // snapshot. A blocked free-arena seat can explicitly try spawning again.
    const world=worldFor(room);
    Object.assign(player,{alive:false,x:world.width/2,y:world.height/2,heading:0,turn:0,spin:0,
      boost:false,score:0,shield:0,travel:0,body:[],bodySerial:0,
      ...(deferSpawn?{queuedNext:true}:!room.round?{spawnPending:true}:{})});
  }
  return player;
}
export function respawn(room,p){
  let x=0,y=0;const world=worldFor(room);
  const occupied=snakes(room).filter(q=>q!==p&&q.alive);
  const checkTail=sharedEndless(room),pickups=checkTail?room.pickups:null;
  const tailLength=(spawnBodySize-1)*spawnSpacing,tailMargin=(2*radius+2)**2;
  for(let i=0;i<32;i++){
    x=rand(room,110,world.width-110);y=rand(room,110,world.height-110);
    const head={x,y};
    const separated=occupied.every(q=>q.body.every(b=>{
      if(d2(b,head)<=65**2)return false;
      // Initial heading is right; the whole straight tail starts to the left.
      return !checkTail||d2(b,{x:bound(b.x,x-tailLength,x),y})>=tailMargin;
    }));
    if(separated&&!pickups?.some(k=>d2(k,head)<V2.pickupClearance**2))break;
    if(i===31)return false;
  }
  delete p.spawnPending;
  Object.assign(p,{x,y,heading:0,spin:0,turn:0,boost:false,score:0,alive:true,defeat:null,shield:45,body:Array.from({length:spawnBodySize},(_,i)=>({x:x-i*spawnSpacing,y})),travel:0,bodySerial:0,...(room.rulesV2?{kills:0,killedBy:null,defeatedBy:null,boostTicks:0,boostActive:false,magnetMs:0,speedMs:0,doubleMs:0}:{})});
  return true;
}
export function applyInput(p,input,now=Date.now()){
  const {seq,angle,boost}=input??{};
  if(!Number.isSafeInteger(seq)||seq<1||!Number.isFinite(angle)||Math.abs(angle)>Math.PI||typeof boost!=='boolean')return 'invalid';
  if(seq<=p.seq)return 'stale';
  p.budget=Math.min(24,p.budget+Math.max(0,now-p.inputAt)*0.024);p.inputAt=now;
  if(p.budget<1)return 'limited';
  p.budget--;p.seq=seq;p.turn=angle;p.boost=boost;p.seen=now;
  return 'ok';
}
function kill(room,p,reason=null){
  const world=worldFor(room);
  p.alive=false;p.boost=false;p.defeat=reason;
  if(room.magnet?.owner===p.id){room.magnet.pickup=null;room.magnet.remainingMs=0;}
  if(room.bodyShield?.owner===p.id){
    Object.assign(room.bodyShield,{pickup:null,charged:false,graceMs:0,brokenMs:0,protectedBodyId:null});
  }
  if(room.portals?.owner===p.id){
    Object.assign(room.portals,{gates:[],serial:0,hop:null,cooldownMs:0,latched:false});
  }
  if(room.rulesV2){v2Death(room,p,reason);return;}
for(let i=3;i<p.body.length;i+=7){
    const b=p.body[i];
    if(room.food.length<120)addFood(room,bound(b.x,18,world.width-18),bound(b.y,18,world.height-18));
  }
}
export function expirePlayer(room,p){
  // Do not change a committed/finished result, or overwrite a physical defeat.
  const row=room.round?.players.get(p.id);
  if(p.alive&&row&&['countdown','active'].includes(room.round.phase)){
    row.score=p.score;row.disconnectReason='disconnect_timeout';
    if(room.round.phase==='active')kill(room,p);
    else{p.alive=false;p.boost=false;}
  }
  room.players.delete(p.id);
}
function activeMagnet(room){
  return room.wideTraining===true&&room.training===true&&room.round?.phase==='active'&&
    room.magnet?.round===room.round.number?room.magnet:null;
}
function prepareMagnet(room,world){
  if(room.wideTraining!==true||room.training!==true||room.round?.phase!=='active')return null;
  const existing=activeMagnet(room);
  if(existing)return existing;
  const player=room.players.values().next().value;
  if(!player?.alive)return null;
  // Spawn one pickup ahead of the initial headed-to-center route. No extra
  // random draw: even seeded ordinary simulation keeps its original path.
  return room.magnet={round:room.round.number,owner:player.id,remainingMs:0,pickup:{
    x:bound(player.x+Math.cos(player.heading)*magnet.pickupDistance,25,world.width-25),
    y:bound(player.y+Math.sin(player.heading)*magnet.pickupDistance,25,world.height-25)
  }};
}
function applyMagnet(room,state,p,dt){
  if(state?.owner!==p.id)return;
  if(state.pickup&&d2(state.pickup,p)<=magnet.pickupRadius**2){
    state.pickup=null;
    state.remainingMs=magnet.durationMs;
  }else if(state.remainingMs>0)state.remainingMs=Math.max(0,state.remainingMs-dt*1000);
  if(state.remainingMs<=0)return;
  for(const f of room.food){
    const dx=p.x-f.x,dy=p.y-f.y,distanceSquared=dx*dx+dy*dy;
    if(distanceSquared===0||distanceSquared>magnet.attractRadius**2)continue;
    const ratio=Math.min(1,magnet.speed*dt/Math.sqrt(distanceSquared));
    f.x+=dx*ratio;f.y+=dy*ratio;
  }
}
function activeBodyShield(room){
  return room.wideTraining===true&&room.training===true&&room.round?.phase==='active'&&
    room.bodyShield?.round===room.round.number?room.bodyShield:null;
}
function prepareBodyShield(room,world){
  if(room.wideTraining!==true||room.training!==true||room.round?.phase!=='active')return null;
  const existing=activeBodyShield(room);
  if(existing)return existing;
  const player=room.players.values().next().value;
  if(!player?.alive)return null;
  return room.bodyShield={round:room.round.number,owner:player.id,charged:false,
    graceMs:0,brokenMs:0,protectedBodyId:null,pickup:{
      x:bound(player.x+Math.cos(player.heading)*bodyShield.pickupDistance,25,world.width-25),
      y:bound(player.y+Math.sin(player.heading)*bodyShield.pickupDistance,25,world.height-25)
    }};
}
function stepBodyShield(state,p,dt){
  if(state.owner!==p.id)return;
  if(state.pickup&&d2(state.pickup,p)<=bodyShield.pickupRadius**2){
    state.pickup=null;
    state.charged=true;
  }
  if(state.graceMs>0)state.graceMs=Math.max(0,state.graceMs-dt*1000);
  if(state.brokenMs>0)state.brokenMs=Math.max(0,state.brokenMs-dt*1000);
}
function resolveShieldCollision(state,p,active,wallDead,dead){
  if(state?.owner!==p.id||(!state.charged&&state.graceMs<=0))return false;
  const contacts=active.filter(q=>q!==p&&q.shield<=0&&!wallDead.has(q));
  // Head-to-head always wins over a simultaneous shieldable body contact.
  const heads=contacts.filter(q=>d2(p,q)<(radius*1.6)**2);
  if(heads.length){
    dead.add(p);
    for(const q of heads)dead.add(q);
    return true;
  }
  let continuing=false;
  for(const q of contacts){
    if(!q.body.slice(3).some(b=>d2(p,b)<(radius*1.38)**2))continue;
    if(state.charged){
      state.charged=false;
      state.graceMs=bodyShield.graceMs;
      state.brokenMs=bodyShield.brokenMs;
      state.protectedBodyId=q.id;
    }else if(state.protectedBodyId!==q.id){
      dead.add(p);
      return true;
    }
    continuing=true;
  }
  // Grace is only for leaving the initial continuous contact. No close call
  // can extend it, and even a single clear tick ends it permanently.
  if(!continuing){state.graceMs=0;state.protectedBodyId=null;}
  return true;
}
function activePortals(room){
  return room.wideTraining===true&&room.training===true&&room.round?.phase==='active'&&
    room.portals?.round===room.round.number?room.portals:null;
}
const validPortalHop=hop=>(hop?.from==='a'&&hop.to==='b')||(hop?.from==='b'&&hop.to==='a');
function preparePortals(room,world){
  if(room.wideTraining!==true||room.training!==true||room.round?.phase!=='active')return null;
  const existing=activePortals(room);
  if(existing)return existing;
  const p=room.players.values().next().value;
  if(!p?.alive)return null;
  const first={id:'a',
    x:bound(p.x+Math.cos(p.heading)*portals.entryDistance,25,world.width-25),
    y:bound(p.y+Math.sin(p.heading)*portals.entryDistance,25,world.height-25)};
  let second;
  // Fixed candidates, longest separation. No draw from the room RNG.
  for(const x of [.24,.76])for(const y of [.26,.74]){
    const candidate={id:'b',x:world.width*x,y:world.height*y};
    if(!second||d2(candidate,first)>d2(second,first))second=candidate;
  }
  return room.portals={round:room.round.number,owner:p.id,gates:[first,second],
    serial:0,hop:null,cooldownMs:0,latched:false};
}
function stepPortals(room,state,active,dead,world,dt){
  const p=room.players.get(state.owner);
  if(!p?.alive||dead.has(p))return;
  state.cooldownMs=Math.max(0,state.cooldownMs-dt*1000);
  const entrance=state.gates.find(g=>d2(p,g)<=portals.triggerRadius**2);
  if(!entrance){state.latched=false;return;}
  if(state.latched||state.cooldownMs>0)return;
  const exit=state.gates.find(g=>g.id!==entrance.id);
  if(!exit)return;
  const dx=exit.x-p.x,dy=exit.y-p.y;
  const tail=p.body.map(b=>({x:b.x+dx,y:b.y+dy}));
  const occupants=active.filter(q=>q!==p);
  for(const b of [exit,...tail]){
    if(b.x<portals.wallPadding||b.x>world.width-portals.wallPadding||
       b.y<portals.wallPadding||b.y>world.height-portals.wallPadding)return;
    if(occupants.some(q=>d2(q,b)<portals.clearance**2||
       q.body.some(part=>d2(part,b)<portals.clearance**2)))return;
  }
  // No food/collision processing is repeated at the destination on this tick.
  p.x=exit.x;p.y=exit.y;p.body=tail;
  state.serial++;state.latched=true;state.cooldownMs=portals.cooldownMs;
  // Label only the last successful crossing for this serial. Rejected exits
  // and cooldown/linger ticks must never imply a new route.
  const hop={from:entrance.id,to:exit.id};
  state.hop=validPortalHop(hop)?hop:null;
  if(room.bodyShield?.owner===p.id){
    // The safe jump necessarily separates the snake from previous contact.
    room.bodyShield.graceMs=0;room.bodyShield.protectedBodyId=null;
  }
}
// snake-upgrade-4: gameplay v2. Active only when room.rulesV2===true (never on wide training).
export const V2=Object.freeze({maxGrowth:144,boostCostTicks:5,dropPerScore:1,minDrop:3,foodCap:220,
feedSize:6,feedTicks:250,botTarget:6,maxBots:5,botRespawnTicks:75,
pickupEveryTicks:200,maxPickups:2,pickupRadius:20,pickupClearance:40,magnetMs:6000,speedMs:3000,doubleMs:8000,magnetRadius:145,magnetSpeed:260});
const v2Names=['Иней','Вихрь','Искра','Комета','Тень'];
const v2Colors=['#f9d883','#deaaff','#ff916a','#58dcff','#c6ff4d'];
const v2Kinds=['magnet','speed','double'];
const sharedEndless=room=>room.rulesV2===true&&!room.round&&!room.training&&!room.quick&&!room.wideTraining;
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
if(p.magnetMs>0)for(const f of room.food){
const dx=p.x-f.x,dy=p.y-f.y,s=dx*dx+dy*dy;
if(s===0||s>V2.magnetRadius**2)continue;
const r=Math.min(1,V2.magnetSpeed*dt/Math.sqrt(s));f.x+=dx*r;f.y+=dy*r;
}
}
// Use final positions from this tick, after lethal collisions. Priority
// cannot depend on which player entered the room or was simulated first.
function awardEndlessPickups(room,active){
 if(!sharedEndless(room)||!room.pickups?.length)return;
 const claimed=new Set(),limit=V2.pickupRadius**2;
 for(let i=0;i<room.pickups.length;){
  const pickup=room.pickups[i];
  const timer=pickup.kind==='magnet'?'magnetMs':pickup.kind==='speed'?'speedMs':pickup.kind==='double'?'doubleMs':null;
  if(!timer){i++;continue;}
  let winner=null,nearest=limit,tied=false;
  for(const p of active){
   if(!p.alive||claimed.has(p))continue;
   const distance=d2(pickup,p);
   if(!(distance<=nearest))continue;
   if(winner&&distance===nearest){tied=true;continue;}
   winner=p;nearest=distance;tied=false;
  }
  if(!winner||tied){i++;continue;}
  // Existing effects apply during movement/food resolution. A new
  // award starts at the boundary, and affects movement/food next tick.
  winner[timer]=V2[timer];claimed.add(winner);
  room.pickups.splice(i,1);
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
room.feed.push({tick:room.tick,victim:p.nick,victimId:p.id,...(killer?{killer:killer.nick,killerId:killer.id}:{}),cause:killer?'snake':reason==='wall'?'wall':'head'});
if(room.feed.length>V2.feedSize)room.feed.shift();
}
p.defeatedBy=killer?.nick??null;p.killedBy=null;p.magnetMs=0;p.speedMs=0;p.doubleMs=0;p.boostTicks=0;
}
// Endless arena (no round, not training): bots fill up to 6 snakes, respawn, bonuses spawn.
function v2Tick(room){
while(room.feed?.length&&room.tick-room.feed[0].tick>V2.feedTicks)room.feed.shift();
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
room.bots.delete(bot.id);
}
for(const bot of room.bots.values()){
if(bot.alive){bot.deadAt=null;continue;}
bot.deadAt??=room.tick;
if(room.tick-bot.deadAt>=V2.botRespawnTicks&&respawn(room,bot))bot.deadAt=null;
}
room.pickups??=[];
if(sharedEndless(room)&&humans&&room.pickups.length<V2.maxPickups&&room.tick%V2.pickupEveryTicks===0){
const w=worldFor(room),kind=v2Kinds[Math.floor(room.random()*v2Kinds.length)];
const occupied=snakes(room).filter(p=>p.alive),clearance=V2.pickupClearance**2;
// No new pickup under a living head or on top of another pickup. A short
// exhausted search simply waits for the next regular spawn interval.
for(let i=0;i<16;i++){
 const point={x:rand(room,60,w.width-60),y:rand(room,60,w.height-60)};
 if(occupied.some(p=>d2(p,point)<clearance)||room.pickups.some(p=>d2(p,point)<clearance))continue;
 room.pickups.push({kind,...point});break;
}
}
}
function v2Snapshot(room,base){
const byId=new Map(snakes(room).map(p=>[p.id,p]));
return {...base,rules:'v2',
players:base.players.map(row=>{
const p=byId.get(row.id);v2Timers(p);
return {...row,kills:p.kills,boost:p.alive&&p.boostActive===true,
...(!p.alive&&p.defeatedBy?{defeatedBy:p.defeatedBy}:{}),
...(p.alive&&p.magnetMs>0?{magnetMs:Math.ceil(p.magnetMs)}:{}),
...(p.alive&&p.speedMs>0?{speedMs:Math.ceil(p.speedMs)}:{}),
...(p.alive&&p.doubleMs>0?{doubleMs:Math.ceil(p.doubleMs)}:{})};
}),
...(room.feed?.length?{feed:room.feed.map(e=>({...e}))}:{}),
...(room.pickups?.length?{bonuses:room.pickups.map(k=>({kind:k.kind,x:rounded(k.x),y:rounded(k.y)}))}:{})};
}
export function step(room,dt=1/25,now=Date.now()){
  room.tick++;
  // Socket state is not a physics condition: a living seat remains collidable.
  const world=worldFor(room);
  const trainingMagnet=prepareMagnet(room,world);
  const trainingBodyShield=prepareBodyShield(room,world);
  const trainingPortals=preparePortals(room,world);
  const active=snakes(room).filter(p=>p.alive);
  if(room.bots?.size&&(room.tick-(room.round?.activeAt??0))%5===1)for(const p of active)if(p.bot)p.turn=botTurn(p,room.food,active,world,room.arena);
  const dead=new Set();
  for(const p of active){
    const turning=steer(p.heading,p.spin,p.turn,dt,room.arena);
    p.heading=turning.heading;p.spin=turning.spin;
    const multiplier=room.rulesV2?v2Speed(room,p,dt):(p.boost?BOOST_MULTIPLIER:1);
    if(room.rulesV2)p.boostActive=multiplier>1;
    const move=BASE_SPEED*multiplier*dt;
    p.x+=Math.cos(p.heading)*move;p.y+=Math.sin(p.heading)*move;
    if(p.x<radius||p.y<radius||p.x>world.width-radius||p.y>world.height-radius){dead.add(p);continue}
    p.travel+=move;
    if(p.travel>=6){
      const samples=Math.floor(p.travel/6);p.travel%=6;p.bodySerial+=samples;
      for(let j=samples-1;j>=0;j--){const back=j*6+p.travel;p.body.unshift({x:p.x-Math.cos(p.heading)*back,y:p.y-Math.sin(p.heading)*back});}
    }
    if(room.rulesV2)v2AfterMove(room,p,dt);
if(trainingMagnet)applyMagnet(room,trainingMagnet,p,dt);
    if(trainingBodyShield)stepBodyShield(trainingBodyShield,p,dt);
    const idx=room.food.findIndex(f=>d2(f,p)<13**2);
    if(idx>=0){room.food.splice(idx,1);p.score+=room.rulesV2&&p.doubleMs>0?2:1;}
    p.body.length=Math.min(p.body.length,12+Math.min(room.rulesV2?V2.maxGrowth:96,p.score*3));
    if(p.shield>0)p.shield--;
  }
  const wallDead=new Set(dead);
  const allied=alliedCollisionRooms.get(room);
  const headDead=new Set();
  if(room.rulesV2){
    for(let i=0;i<active.length;i++)for(let j=i+1;j<active.length;j++){
      const p=active[i],q=active[j];
      if(p.shield>0||q.shield>0||wallDead.has(p)||wallDead.has(q)||
        (allied?.has(p)&&allied.get(p)===allied.get(q)))continue;
      if(d2(p,q)<(radius*1.6)**2){headDead.add(p);headDead.add(q);}
    }
    for(const p of headDead)dead.add(p);
  }
  for(const p of active){
    if(headDead.has(p)||wallDead.has(p)||p.shield>0)continue;
    if(resolveShieldCollision(trainingBodyShield,p,active,wallDead,dead))continue;
    for(const q of active){
      if(p===q||q.shield>0||wallDead.has(q))continue;
      if(allied?.has(p)&&allied.get(p)===allied.get(q))continue;
      if(!room.rulesV2&&d2(p,q)<(radius*1.6)**2){dead.add(p);dead.add(q);break;}
      if(q.body.slice(3).some(b=>d2(p,b)<(radius*1.38)**2)){dead.add(p);if(room.rulesV2)p.killedBy=q.id;break;}
    }
  }
  if(trainingPortals)stepPortals(room,trainingPortals,active,dead,world,dt);
  for(const p of dead)kill(room,p,wallDead.has(p)?'wall':'snake');
  if(room.rulesV2)awardEndlessPickups(room,active);
  while(room.food.length<foodTarget(room))addFood(room);
if(room.rulesV2)v2Tick(room);
}
const rounded=n=>Math.round(n*10)/10;
export function snapshot(room){
return room.rulesV2?v2Snapshot(room,baseSnapshot(room)):baseSnapshot(room);
}
function baseSnapshot(room){
  const effect=activeMagnet(room);
  const shield=activeBodyShield(room);
  const gates=activePortals(room);
  return {tick:room.tick,arena:room.arena,training:room.training,world:worldFor(room),food:room.food.map(f=>[rounded(f.x),rounded(f.y)]),
    // The local wide variant moves pellets. Preserve colors while they move,
    // without changing the existing [x,y] food shape or any stock packet.
    ...(room.wideTraining===true&&room.training===true?{foodTints:room.food.map(f=>(f.id-1)%5)}:{}),
    ...(effect||shield?{bonuses:[
      ...(effect?.pickup?[{kind:'magnet',x:rounded(effect.pickup.x),y:rounded(effect.pickup.y)}]:[]),
      ...(shield?.pickup?[{kind:'shield',x:rounded(shield.pickup.x),y:rounded(shield.pickup.y)}]:[])
    ]}:{}),
    ...(gates?{portals:gates.gates.map(g=>({id:g.id,x:rounded(g.x),y:rounded(g.y)}))}:{}),
    players:snakes(room).map(p=>({id:p.id,nick:p.nick,...(p.bot?{bot:true}:{}),color:p.color,...(p.skin?{skin:p.skin}:{}),alive:p.alive,shield:p.shield>0,score:p.score,heading:p.heading,...(room.arena==='ice'?{spin:p.spin}:{}),turn:p.turn,boost:p.boost,ack:p.seq,bodySerial:p.bodySerial,x:rounded(p.x),y:rounded(p.y),body:p.body.map(b=>[rounded(b.x),rounded(b.y)]),
      ...(!p.alive&&!p.bot&&(p.defeat==='wall'||p.defeat==='snake')?{defeat:p.defeat}:{}),
      ...(!p.alive&&!p.bot&&p.spawnPending===true?{spawnPending:true}:{}),
      ...(p.alive&&effect?.owner===p.id&&effect.remainingMs>0?{magnetMs:Math.ceil(effect.remainingMs)}:{}),
      ...(p.alive&&shield?.owner===p.id?{
        ...(shield.charged?{bodyShield:true}:{}),
        ...(shield.brokenMs>0?{bodyShieldBrokenMs:Math.ceil(shield.brokenMs)}:{})
      }:{}),
      ...(p.alive&&!p.bot&&gates?.owner===p.id&&gates.serial>0?{
        portalSerial:gates.serial,
        ...(validPortalHop(gates.hop)?{portalHop:{from:gates.hop.from,to:gates.hop.to}}:{})
      }:{})}))};
}
