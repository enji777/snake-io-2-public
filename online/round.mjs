import {respawn,resetFood,snakes,worldFor} from './game.mjs';
import {freshRoundSeed,roundRandom} from './rng.mjs';
export const TICK_MS=40;
const copy=p=>({id:p.id,nick:p.nick,score:p.score,...(p.bot?{bot:true}:{})});
export function createRound({seconds=60,countdown=3}={}){
 return {number:0,phase:'waiting',countdownTicks:Math.max(1,Math.round(countdown*1000/TICK_MS)),lengthTicks:Math.max(1,Math.round(seconds*1000/TICK_MS)),until:0,activeAt:0,players:new Map(),ranking:[],cause:null};
}
export function hostId(room){return room.players.values().next().value?.id??null;}
const simulationFields=['x','y','heading','turn','spin','boost','score','alive','defeat','shield','body','travel','bodySerial','kills','killedBy','defeatedBy','boostTicks','boostActive','magnetMs','speedMs','doubleMs'];
export function prepareRound(room,p,seed,{requireCompleteRoster=false}={}){
 const round=room.round;
 if(!round)return 'wrong_mode';
 if(hostId(room)!==p.id)return 'not_host';
 if(round.phase==='active'||round.phase==='countdown')return 'round_already_started';
 const roster=[...room.players.values()].filter(q=>q.streams.size>0).map(q=>q.id);
 if(!roster.includes(p.id))return 'stream_required';
 if(room.training||room.quickBot)roster.push(...room.bots.keys());
 seed??=freshRoundSeed();
 if(!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw new RangeError('invalid_round_seed');
 const copyMap=map=>new Map([...map].map(([id,q])=>[id,{...q,alive:false,boost:false,score:0,defeat:null}]));
 const trial={...room,players:copyMap(room.players),bots:copyMap(room.bots),random:roundRandom(seed),food:[]};
 const players=new Map(),world=worldFor(trial);
 resetFood(trial);
 for(const id of roster){
  const q=trial.players.get(id)??trial.bots.get(id);
  if(!respawn(trial,q)){
   if(requireCompleteRoster)return 'spawn_failed';
   continue;
  }
  const angle=Math.atan2(world.height/2-q.y,world.width/2-q.x);
  q.heading=q.turn=angle;
  q.body=q.body.map((_,i)=>({x:q.x-Math.cos(angle)*i*6,y:q.y-Math.sin(angle)*i*6}));
  players.set(q.id,copy(q));
 }
 return {seed,roster:players,trial};
}
export function publishRound(room,{seed,roster,trial}){
 for(const q of snakes(room)){
  const trained=trial.players.get(q.id)??trial.bots.get(q.id);
  for(const field of simulationFields)q[field]=trained[field];
  q.roomReady=false;
  if(roster.has(q.id))q.queuedNext=false;
 }
 room.random=trial.random;room.food=trial.food;room.foodSerial=trial.foodSerial;
 if(room.rulesV2){room.feed=[];room.pickups=[];room.displayKills=new Map();}
 const round=room.round;
 round.seed=seed;round.players=roster;round.ranking=[];round.cause=null;round.number++;
 round.phase='countdown';round.until=room.tick+round.countdownTicks;
}
export function startRound(room,p,seed){
 const prepared=prepareRound(room,p,seed);
 if(typeof prepared==='string')return prepared;
 publishRound(room,prepared);
 return 'ok';
}
function finish(round,cause){
 const ranked=[...round.players.values()].sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
 let rank=0;
 round.ranking=ranked.map((p,i)=>{if(!i||p.score!==ranked[i-1].score)rank=i+1;return {...p,rank};});
 round.phase='finished';round.cause=cause;
}
export function tickRound(room,runPhysics){
 const r=room.round;
 if(!r||r.phase==='active')runPhysics();
 else if(r.phase==='countdown')room.tick++;
 if(!r)return;
 if(r.phase==='countdown'&&room.tick>=r.until){r.phase='active';r.activeAt=room.tick;r.until=room.tick+r.lengthTicks;}
 else if(r.phase==='active'){
  for(const entry of r.players.values()){
   const p=room.players.get(entry.id)??room.bots?.get(entry.id);
   if(p){
    entry.score=p.score;
    if(room.rulesV2)room.displayKills?.set(entry.id,p.kills??0);
   }
  }
  if(room.tick>=r.until)finish(r,'time');
  else if(![...r.players.keys()].some(id=>(room.players.get(id)??room.bots?.get(id))?.alive))finish(r,'eliminated');
 }
}
export function roundView(room){
 const r=room.round;
 if(!r)return undefined;
 return {number:r.number,phase:r.phase,training:room.training,host:hostId(room),leftMs:['active','countdown'].includes(r.phase)?Math.max(0,(r.until-room.tick)*TICK_MS):0,ranking:r.ranking,cause:r.cause};
}
