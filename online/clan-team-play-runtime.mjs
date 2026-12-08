import {randomBytes} from 'node:crypto';
import {CLAN_TEAM_RULES,createClanTeamSimulation} from './clan-team-simulation.mjs';
import {freshRoundSeed} from './rng.mjs';

export const CLAN_TEAM_PLAY_TICK_MS=1000/CLAN_TEAM_RULES.tickHz;
const maxTime=Number.MAX_SAFE_INTEGER-1_000_000;
const account=id=>Number.isSafeInteger(id)&&id>0;
const bounded=(n,a,b)=>Number.isSafeInteger(n)&&n>=a&&n<=b;
const cupSlot=value=>bounded(value,1,3);
const cupField=value=>cupSlot(value)?{cupGame:value}:{};
const exactMode=(value,challengeId,cupGame)=>value?.challengeId===challengeId&&(value.cupGame??null)===cupGame;
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const matchKey=value=>typeof value==='string'&&/^clan_[a-f0-9]{64}$/.test(value);
const callable=value=>typeof value==='function';
const assure=(value,error)=>{if(!value)throw TypeError(error);};
const noMatch=Object.freeze({state:'no_match'});
const viewOf=(state,data)=>Object.freeze({state,...data});
const normalClock=()=>Math.floor(performance.now());
const side=['amber','mint'];
const colors=['#f6ac63','#7df0b6'];
function verifiedResult(result){
 if(result?.cause!=='time'||!Array.isArray(result.teams)||result.teams.length!==2)return null;
 const teams=[];
 for(const [index,value] of result.teams.entries()){
  if(value?.team!==side[index]||value.color!==colors[index]||
    !bounded(value.score,0,CLAN_TEAM_RULES.activeTicks*CLAN_TEAM_RULES.teamSize))return null;
  teams.push(Object.freeze({team:value.team,color:value.color,score:value.score}));
 }
 const winner=teams[0].score===teams[1].score?null:side[teams[0].score>teams[1].score?0:1];
 if(result.winner!==winner)return null;
 return Object.freeze({cause:'time',winner,teams:Object.freeze(teams)});
}
const resultFor=(result,team)=>Object.freeze({...result,outcome:result.winner===null?'draw':result.winner===team?'win':'loss'});
const tracked=(record,game)=>record?.matchId===game.matchId&&record.challengeId===game.challengeId;
const sameResult=(a,b)=>a!==null&&b!==null&&JSON.stringify(a)===JSON.stringify(b);
const matchScope=(game,stage=game.stage)=>({challengeId:game.challengeId,matchId:game.matchId,stage,...cupField(game.cupGame)});
function persistedView(record){
 if(!record||!uuid(record.challengeId)||!matchKey(record.matchId)||!side.includes(record.team))return noMatch;
 if(Object.hasOwn(record,'cupGame')&&!cupSlot(record.cupGame))return noMatch;
 const {challengeId,matchId,team}=record;
 const scope={challengeId,matchId,team,...cupField(record.cupGame)};
 if(record.state==='running')return viewOf('blocked',{...scope,stage:'start'});
 const withDate=bounded(record.playedAt,0,maxTime)?{playedAt:record.playedAt}:{};
 if(record.state==='aborted')return viewOf('aborted',{...scope,...withDate});
 if(record.state!=='finished')return noMatch;
 const result=verifiedResult(record.result);
 return result?viewOf('finished',{...scope,result:resultFor(result,team),...withDate}):noMatch;
}

const cleanClan=id=>account(id)?String(id):
  typeof id==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/.test(id)&&
    (!/^\d+$/.test(id)||(/^[1-9]\d*$/.test(id)&&account(Number(id))))?id:null;

function normalizedRoster(value,id,wall){
 if(!value||typeof value!=='object'||!uuid(value.challengeId)||!bounded(value.expiresAt,0,maxTime)||
   value.expiresAt<=wall||!Array.isArray(value.teams)||value.teams.length!==2)return null;
 const cupGame=Object.hasOwn(value,'cupGame')?value.cupGame:null;
 if(Object.hasOwn(value,'cupGame')&&!cupSlot(cupGame))return null;
 const clanIds=new Set(),ids=new Set(),teamOf=new Map();
 const teams=[];
 for(const [index,group] of value.teams.entries()){
  const clanId=cleanClan(group?.clanId);
  if(!clanId||clanIds.has(clanId)||!Array.isArray(group.players)||group.players.length!==2)return null;
  clanIds.add(clanId);
  const players=[];
  for(const p of group.players){
   if(!account(p?.accountId)||ids.has(p.accountId)||typeof p.nick!=='string'||!p.nick.trim()||
     [...p.nick].length>24||/[\p{Cc}\p{Cf}]/u.test(p.nick))return null;
   ids.add(p.accountId);teamOf.set(p.accountId,side[index]);
   players.push({accountId:p.accountId,nick:p.nick});
  }
  players.sort((a,b)=>a.accountId-b.accountId);teams.push({clanId,players});
 }
 if(!ids.has(id))return null;
 const {challengeId,expiresAt}=value,identity=JSON.stringify({challengeId,expiresAt,teams});
 return {challengeId,expiresAt,teams,cupGame,ids:[...ids],teamOf,identity,key:identity+':'+(cupGame??0)};
}
function publicFrame(raw){
 const {tick,arena,world,food,mode,ruleVersion,phase,countdownTicksLeft,
   activeTicks,activeTicksLeft,players,teams}=raw;
 return Object.freeze({tick,arena,world:Object.freeze({width:world.width,height:world.height}),
  food:Object.freeze(food.map(([x,y])=>Object.freeze([x,y]))),mode,ruleVersion,phase,
  countdownTicksLeft,activeTicks,activeTicksLeft,teams:Object.freeze(teams.map(({team,color,score})=>Object.freeze({team,color,score}))),
  players:Object.freeze(players.map(({id,nick,color,alive,score,heading,turn,boost,ack,bodySerial,x,y,body,defeat,team,
    foodContribution,respawnTicksLeft})=>Object.freeze({id,nick,color,alive,score,heading,turn,boost,ack,bodySerial,x,y,
    body:Object.freeze(body.map(([xx,yy])=>Object.freeze([xx,yy]))),...(defeat?{defeat}:{}),team,foodContribution,respawnTicksLeft}))),
 });
}

/**
 * Local process lifetime only: no admission permissions, persistence or
 * rewards escape the injected ready-roster reader. The caller authenticates
 * every account argument (including attachment and lifetime of SSE).
 * Roster validation produces a defensive copy, never a live database row.
 * With a trusted match store, the durable reservation precedes exposure of
 * any live seat, and the final acknowledgement precedes publication of any
 * result. Unknown writes are not replayed; only read-back can resolve them.
 * Without a store this module remains process-local for isolated fixtures.
 */
export function makeClanTeamPlayRuntime({readRoster,matchStore=null,now=normalClock,wallNow=Date.now,makeSeed=freshRoundSeed,
  schedule=setInterval,cancel:stopSchedule=clearInterval,onError=()=>{},
  maxMatches=16,maxPending=48,maxConsumed=512,maxSubscribers=128,maxPerAccount=4,maxReads=256,
  readyTtlMs=90_000,resultTtlMs=120_000,maxMatchAgeMs=240_000,readTimeoutMs=2500,writeTimeoutMs=2500,
}={}){
 assure([readRoster,now,wallNow,makeSeed,schedule,stopSchedule,onError].every(callable)&&
  bounded(maxMatches,1,128)&&bounded(maxPending,1,128)&&bounded(maxConsumed,1,4096)&&
  bounded(maxSubscribers,1,512)&&bounded(maxPerAccount,1,16)&&bounded(maxReads,4,1024)&&
  bounded(readyTtlMs,40,300_000)&&bounded(resultTtlMs,40,300_000)&&
  bounded(maxMatchAgeMs,123_000,900_000)&&bounded(readTimeoutMs,25,30_000)&&bounded(writeTimeoutMs,25,30_000)&&
  (matchStore===null||[matchStore.start,matchStore.finish,matchStore.abort,matchStore.recoverAbandoned,matchStore.readOwn].every(callable)),
  'clan_team_play_configuration');
 const pending=new Map(),pendingByAccount=new Map(),active=new Map(),byAccount=new Map();
 const results=new Map(),consumed=new Map(),subscriptions=new Map(),readyFlights=new Map();
 const timedReads=new Set();
 let closed=false,numSubscribers=0,rawReads=0,rawWrites=0,lastAt=-1,lastWall=-1;
 function clock(){
  const at=now(),wall=wallNow();
  assure(bounded(at,0,maxTime)&&at>=lastAt&&bounded(wall,0,maxTime),'invalid_clan_team_play_clock');
  lastAt=at;lastWall=Math.max(lastWall,wall);
  return {at,wall:lastWall};
 }
 const report=code=>{try{onError(new Error(code));}catch{/* Logging cannot affect the game. */}};
 function request(fn,kind,write=false){
  if(closed||(write?rawWrites>=maxMatches*2:rawReads>=maxReads))return Promise.resolve({ok:false});
  if(write)rawWrites++;else rawReads++;
  const release=()=>{if(write)rawWrites--;else rawReads--;};
  const raw=Promise.resolve().then(()=>{if(closed)throw Error('closed');return fn();});
  return new Promise(resolve=>{
   let settled=false,timer;
   const finish=reply=>{
    if(settled)return;
    settled=true;clearTimeout(timer);timedReads.delete(abort);
    resolve(reply);
   };
   const abort=()=>finish({ok:false});
   timedReads.add(abort);
   timer=setTimeout(()=>{report('clan_team_'+kind+'_timeout');abort();},write?writeTimeoutMs:readTimeoutMs);
   raw.then(value=>{release();finish({ok:true,value});},
     ()=>{release();if(!closed)report('clan_team_'+kind+'_failed');abort();});
  });
 }
 const requestRoster=id=>request(()=>readRoster(id),'roster');
 const requestOwn=id=>matchStore?request(()=>matchStore.readOwn(id),'play_read'):Promise.resolve({ok:true,value:null});
 const requestWrite=(action,body)=>request(()=>matchStore[action](body),'play_'+action,true);
 const ownsGame=game=>active.get(game.matchId)===game;
 function rememberStored(id,state,time){
  if(state.state==='finished'||state.state==='aborted'){
   results.delete(id);results.set(id,{until:time.at+resultTtlMs,dto:state});
   trimResults();
  }
  return state;
 }
 function checkView(roster,id,entry=null){
  return viewOf('ready_check',{challengeId:roster.challengeId,team:roster.teamOf.get(id),...cupField(roster.cupGame),
    readyCount:entry?.ready.size??0,readyTotal:4,myReady:entry?.ready.has(id)??false,checking:Boolean(entry?.validation)});
 }
 function known(id,{at,wall}){
  const game=byAccount.get(id);
  if(game){
   if(game.phase!=='running')return viewOf(game.phase,{...matchScope(game),team:game.seats.get(id).team});
   const seat=game.seats.get(id);
   return viewOf('running',{challengeId:game.challengeId,matchId:game.matchId,seatId:seat.seatId,team:seat.team,
     ...cupField(game.cupGame),snapshot:game.frame});
  }
  const waiting=pendingByAccount.get(id);
  if(waiting&&at<waiting.until&&wall<waiting.roster.expiresAt)return checkView(waiting.roster,id,waiting);
  const done=results.get(id);
  return done&&at<done.until?done.dto:noMatch;
 }
 function removeListener(id,group,wrapped){
  if(!group.delete(wrapped))return;
  numSubscribers--;
  if(!group.size&&subscriptions.get(id)===group)subscriptions.delete(id);
 }
 function deliver(id,group,wrapped,state){
  if(!group.has(wrapped))return;
  try{wrapped(state);}catch{removeListener(id,group,wrapped);}
 }
 function publish(id,time,override){
  const group=subscriptions.get(id);
  if(!group)return;
  // Re-evaluate the authoritative state per callback. Even a re-entrant
  // listener can't feed a subsequently canceled readiness view to its peers.
  for(const wrapped of [...group])deliver(id,group,wrapped,override??known(id,time));
 }
 const current=entry=>pending.get(entry.roster.challengeId)===entry;
 function discard(entry,time,notify=true){
  if(!current(entry))return false;
  pending.delete(entry.roster.challengeId);entry.validation=null;
  for(const id of entry.roster.ids)if(pendingByAccount.get(id)===entry)pendingByAccount.delete(id);
  if(notify)for(const id of entry.roster.ids)publish(id,time);
  return true;
 }
 function dropGame(game,time,notify=true){
  if(active.get(game.matchId)!==game)return;
  active.delete(game.matchId);
  for(const id of game.seats.keys())if(byAccount.get(id)===game)byAccount.delete(id);
  if(notify)for(const id of game.seats.keys())publish(id,time);
 }
 function prune(time){
  const {at,wall}=time;
  for(const [challenge,expiresAt] of consumed)if(wall>=expiresAt)consumed.delete(challenge);
  for(const [id,done] of results)if(at>=done.until){results.delete(id);publish(id,time);}
  for(const entry of pending.values())
    if(at>=entry.until||wall>=entry.roster.expiresAt)discard(entry,time);
 }
 async function view(id){
  assure(account(id),'invalid_clan_team_player');
  if(closed)return noMatch;
  const before=known(id,clock());
  if(['finished','aborted'].includes(before.state)&&cupSlot(before.cupGame)){
   const reply=await requestRoster(id);
   if(closed)return noMatch;
   const time=clock(),latest=known(id,time);
   if(latest!==before)return latest;
   const fresh=reply.ok?normalizedRoster(reply.value,id,time.wall):null;
   if(fresh?.cupGame&&fresh.challengeId!==before.challengeId&&!consumed.has(fresh.challengeId)){
    // Only the separately authorized fresh cup proposal can replace a cached
    // terminal display. The original durable personal history is untouched.
    results.delete(id);
    return checkView(fresh,id);
   }
   return before;
  }
  if(['running','finished','aborted','settling'].includes(before.state))return before;
  const blocked=before.state==='blocked'?byAccount.get(id):null;
  if(blocked){
   // A read may confirm precisely the finished/aborted write already sent.
   // Never reconstruct a live simulation from a durable start with a lost ACK.
   if(blocked.stage!=='finish'&&blocked.stage!=='abort')return before;
   const reply=await requestOwn(id);
   if(closed)return noMatch;
   const time=clock();
   if(byAccount.get(id)!==blocked||!ownsGame(blocked)||blocked.phase!=='blocked'||!reply.ok||
      reply.value?.team!==blocked.seats.get(id)?.team)return known(id,time);
   if(blocked.stage==='finish')applyFinish(blocked,reply.value,time);
   else applyAbort(blocked,reply.value,time);
   return known(id,time);
  }
  const checked=before.state==='ready_check'?pendingByAccount.get(id):null;
  const [reply,stored]=await Promise.all([requestRoster(id),checked?null:requestOwn(id)]);
  if(closed)return noMatch;
  const time=clock(),after=known(id,time);
  if(['running','finished','aborted','settling','blocked'].includes(after.state))return after;
  // A stale read may invalidate only the exact pending object it checked.
  // A transient transport failure hides the pending view but preserves the
  // reservation; failed reads are not evidence of an authoritative change.
  if(checked&&(pendingByAccount.get(id)!==checked||!current(checked)))return after;
  if(!checked&&after!==noMatch)return after;
  const roster=reply.ok?normalizedRoster(reply.value,id,time.wall):null;
  if(stored?.ok){
   const saved=persistedView(stored.value);
   if(saved!==noMatch&&(!roster||saved.challengeId===roster.challengeId||saved.state==='blocked'))
    return rememberStored(id,saved,time);
  }
  if(!reply.ok||stored?.ok===false)return noMatch;
  if(checked){
   if(roster?.key!==checked.roster.key){
    discard(checked,time);
    // Mode switches require fresh explicit consent, even for the same challenge.
    // Keep roster disappearance/ordinary divergence behavior unchanged.
    return roster?.challengeId===checked.roster.challengeId&&roster.cupGame!==checked.roster.cupGame&&
      (!roster.cupGame||matchStore)&&!consumed.has(roster.challengeId)?checkView(roster,id):noMatch;
   }
   if(after!==noMatch)return after;
   discard(checked,time);
  }
  return roster&&(!roster.cupGame||matchStore)&&!consumed.has(roster.challengeId)?checkView(roster,id):noMatch;
 }
 function ready(id,challengeId,cupGame=null){
  assure(account(id)&&uuid(challengeId)&&(cupGame===null||cupSlot(cupGame)),'invalid_clan_team_ready');
  if(closed)return Promise.resolve(noMatch);
  const time=clock();prune(time);
  const state=known(id,time);
  if(['running','settling','blocked'].includes(state.state))
   return Promise.resolve(exactMode(state,challengeId,cupGame)?state:noMatch);
  if((state.state==='finished'||state.state==='aborted')&&state.challengeId===challengeId)
   return Promise.resolve(exactMode(state,challengeId,cupGame)?state:noMatch);
  const previous=readyFlights.get(id);
  if(previous)return exactMode(previous,challengeId,cupGame)?previous.promise:Promise.resolve(noMatch);
  if(readyFlights.size>=maxReads)return Promise.resolve(noMatch);
  const flight={challengeId,cupGame,observedEntry:pending.get(challengeId)};
  readyFlights.set(id,flight);
  flight.promise=(async()=>{
   try{
    const [reply,stored]=await Promise.all([requestRoster(id),requestOwn(id)]);
    if(closed)return noMatch;
    const time=clock();prune(time);
    if(readyFlights.get(id)!==flight||byAccount.has(id)){
     const current=known(id,time);
     return exactMode(current,challengeId,cupGame)?current:noMatch;
    }
    const entryForId=pendingByAccount.get(id);
    if(!reply.ok||!stored.ok)return noMatch;
    const saved=persistedView(stored.value);
    if(saved!==noMatch&&(saved.challengeId===challengeId||saved.state==='blocked'))
     return exactMode(saved,challengeId,cupGame)?rememberStored(id,saved,time):noMatch;
    const roster=normalizedRoster(reply.value,id,time.wall);
    if(!roster||roster.challengeId!==challengeId||consumed.has(challengeId)){
     if(entryForId===flight.observedEntry&&exactMode(entryForId?.roster,challengeId,cupGame))discard(entryForId,time);
     return noMatch;
    }
    let entry=pending.get(challengeId);
    if(entry&&entry.roster.key!==roster.key){
     // An older authority read cannot evict a newer pending incarnation.
     if(entry!==flight.observedEntry)return noMatch;
     const isModeSwitch=entry.roster.cupGame!==roster.cupGame;
     discard(entry,time);
     if(!isModeSwitch)return noMatch;
     entry=null;
    }
    if(!exactMode(roster,challengeId,cupGame)||(cupGame!==null&&!matchStore))return noMatch;
    const pendingForId=pendingByAccount.get(id);
    if(pendingForId&&pendingForId!==entry)return noMatch;
    if(!entry){
     if(pending.size>=maxPending||roster.ids.some(n=>pendingByAccount.has(n)||byAccount.has(n)))return noMatch;
     entry={roster,ready:new Set(),until:time.at+readyTtlMs,validation:null};
     pending.set(challengeId,entry);
     for(const n of roster.ids)pendingByAccount.set(n,entry);
    }
    const before=entry.ready.size;
    entry.ready.add(id);
    if(entry.ready.size===4&&!entry.validation)await tryLaunch(entry,time);
    else if(entry.ready.size!==before)for(const n of roster.ids)publish(n,time);
    const current=closed?noMatch:known(id,clock());
    return exactMode(current,challengeId,cupGame)?current:noMatch;
   }finally{
    if(readyFlights.get(id)===flight)readyFlights.delete(id);
   }
  })();
  return flight.promise;
 }
 async function tryLaunch(entry,time){
  const {roster}=entry,token={};
  entry.validation=token;
  for(const id of roster.ids)publish(id,time);
  if(!current(entry)||entry.validation!==token||closed)return;
  const reads=await Promise.all(roster.ids.map(requestRoster));
  if(closed)return;
  const verifiedAt=clock();prune(verifiedAt);
  if(!current(entry)||entry.validation!==token||entry.ready.size!==4)return;
  if(active.size>=maxMatches||consumed.size>=maxConsumed||consumed.has(roster.challengeId)||
    roster.ids.some(id=>byAccount.has(id)||pendingByAccount.get(id)!==entry)||
    reads.some((reply,i)=>!reply.ok||
      normalizedRoster(reply.value,roster.ids[i],verifiedAt.wall)?.key!==roster.key)){
    discard(entry,verifiedAt);return;
  }
  let game;
  try{
   const sim=createClanTeamSimulation({now:verifiedAt.at,seed:makeSeed(),teams:roster.teams.map(({clanId,players})=>({
    clanId,players:players.map(({accountId,nick})=>({accountId,nick:[...nick.trim()].slice(0,18).join(''),ready:true})),
   }))});
   game={challengeId:roster.challengeId,cupGame:roster.cupGame,matchId:'clan_'+randomBytes(32).toString('hex'),
    sim,seats:new Map(sim.seats.map(s=>[s.accountId,s])),frame:publicFrame(sim.snapshot()),until:verifiedAt.at+maxMatchAgeMs,
    phase:matchStore?'settling':'running',stage:matchStore?'start':null};
  }catch{report('clan_team_play_spawn_failed');discard(entry,verifiedAt);return;}
  discard(entry,verifiedAt,false);
  consumed.set(game.challengeId,roster.expiresAt);
  active.set(game.matchId,game);
  for(const id of game.seats.keys()){results.delete(id);byAccount.set(id,game);}
  for(const id of game.seats.keys())publish(id,verifiedAt);
  if(matchStore){
   if(closed||!ownsGame(game))return;
   const reply=await requestWrite('start',{challengeId:game.challengeId,matchId:game.matchId,teams:roster.teams,
    ...cupField(game.cupGame)});
   if(closed||!ownsGame(game))return;
   // Only an explicit no-write rejection can be released. If promotion won
   // the race with a friendly start, prove the exact frozen roster changed
   // only its cup scope before allowing an entirely new ready check.
   if(reply.ok&&reply.value===null&&game.cupGame===null&&await releasePromoted(game,roster))return;
   if(closed||!ownsGame(game))return;
   const time=clock();
   if(!reply.ok||!tracked(reply.value,game)||reply.value.state!=='running'){block(game,time);return;}
   game.phase='running';game.stage=null;game.until=time.at+maxMatchAgeMs;
   for(const id of game.seats.keys())publish(id,time);
  }
 }
 async function releasePromoted(game,roster){
  const checks=await Promise.all(roster.ids.map(requestRoster));
  if(closed||!ownsGame(game)||game.phase!=='settling'||game.stage!=='start')return false;
  const time=clock();
  const promoted=checks.map((check,index)=>check.ok?normalizedRoster(check.value,roster.ids[index],time.wall):null);
  const proof=promoted[0];
  if(!proof||proof.identity!==roster.identity||!cupSlot(proof.cupGame)||promoted.some(next=>next?.key!==proof.key))return false;
  dropGame(game,time,false);
  consumed.delete(roster.challengeId);
  for(const id of roster.ids)publish(id,time,checkView(proof,id));
  return true;
 }
 async function cancel(id,challengeId,cupGame=null){
  assure(account(id)&&uuid(challengeId)&&(cupGame===null||cupSlot(cupGame)),'invalid_clan_team_ready');
  if(closed)return noMatch;
  const time=clock();prune(time);
  const flight=readyFlights.get(id);
  // A cancellation before the roster reader completes withdraws that
  // pending request too. It cannot change another account or challenge.
  if(exactMode(flight,challengeId,cupGame))readyFlights.delete(id);
  const entry=pendingByAccount.get(id);
  if(!exactMode(entry?.roster,challengeId,cupGame)||!entry.ready.delete(id)){
   const state=known(id,time);
   return exactMode(state,challengeId,cupGame)?state:noMatch;
  }
  entry.validation=null;
  if(!entry.ready.size){
   discard(entry,time,false);
   for(const n of entry.roster.ids)publish(n,time,checkView(entry.roster,n));
   return checkView(entry.roster,id);
  }
  for(const n of entry.roster.ids)publish(n,time);
  return known(id,time);
 }
 function subscribe(id,listener){
  assure(account(id)&&callable(listener),'invalid_clan_team_subscription');
  if(closed||numSubscribers>=maxSubscribers)return null;
  const time=clock();
  let group=subscriptions.get(id);
  if(group?.size>=maxPerAccount)return null;
  if(!group){group=new Set();subscriptions.set(id,group);}
  const wrapped=state=>listener(state);
  group.add(wrapped);numSubscribers++;
  const first=known(id,time);
  deliver(id,group,wrapped,first);
  if(!group.has(wrapped))return null;
  if(first===noMatch)void view(id).then(state=>{
   if(closed||state===noMatch)return;
   const current=known(id,clock());
   if(current!==noMatch)deliver(id,group,wrapped,current);
   else if((state.state==='ready_check'&&state.readyCount===0&&!consumed.has(state.challengeId))||
     ['blocked','aborted','finished'].includes(state.state))deliver(id,group,wrapped,state);
  }).catch(()=>report('clan_team_subscription_view_failed'));
  return ()=>removeListener(id,group,wrapped);
 }
 function input(id,matchId,command){
  assure(account(id),'invalid_clan_team_player');
  if(closed)return 'disabled';
  const game=byAccount.get(id);
  if(!matchKey(matchId)||!game||game.matchId!==matchId)return 'match_mismatch';
  if(!command||typeof command!=='object'||Array.isArray(command)||Object.keys(command).length!==2||
    !Object.hasOwn(command,'seq')||!Object.hasOwn(command,'angle')||
    !bounded(command.seq,1,Number.MAX_SAFE_INTEGER)||!Number.isFinite(command.angle)||Math.abs(command.angle)>Math.PI)return 'invalid';
  if(game.phase!=='running'||!subscriptions.get(id)?.size)return 'disabled';
  const seat=game.seats.get(id);
  return game.sim.input({accountId:id,seatId:seat.seatId,seq:command.seq,angle:command.angle},clock().at);
 }
 function trimResults(changed=null){
  while(results.size>maxMatches*8){
   const id=results.keys().next().value;
   results.delete(id);changed?.add(id);
  }
 }
 function closeResult(game,state,time,record){
  dropGame(game,time,false);
  const changed=new Set();
  for(const [id,seat] of game.seats){
   results.delete(id);
   const attrs={challengeId:game.challengeId,matchId:game.matchId,team:seat.team,...cupField(game.cupGame),
     ...(bounded(record?.playedAt,0,maxTime)?{playedAt:record.playedAt}:{})};
   const dto=state==='aborted'?viewOf('aborted',attrs):
     viewOf('finished',{...attrs,seatId:seat.seatId,result:resultFor(game.result,seat.team)});
   results.set(id,{until:time.at+resultTtlMs,dto});
   changed.add(id);
  }
  trimResults(changed);
  for(const id of changed)publish(id,time);
 }
 function applyFinish(game,record,time){
  if(tracked(record,game)&&record.state==='finished'&&sameResult(verifiedResult(record.result),game.result)){
   closeResult(game,'finished',time,record);return true;
  }
  return false;
 }
 function applyAbort(game,record,time){
  if(tracked(record,game)&&record.state==='aborted'){
   closeResult(game,'aborted',time,record);return true;
  }
  return false;
 }
 function block(game,time){
  game.phase='blocked';game.frame=null;game.until=time.at+resultTtlMs;
  for(const id of game.seats.keys())publish(id,time);
 }
 function persistTerminal(game,stage,time){
  game.phase='settling';game.stage=stage;game.frame=null;
  for(const id of game.seats.keys())publish(id,time);
  if(closed||!ownsGame(game))return;
  const method=stage==='finish'?'finish':'abort',apply=stage==='finish'?applyFinish:applyAbort;
  void requestWrite(method,{matchId:game.matchId,...(stage==='finish'?{result:game.result}:{})}).then(reply=>{
   if(closed||!ownsGame(game))return;
   const at=clock();
   if(!reply.ok||!apply(game,reply.value,at))block(game,at);
  }).catch(()=>{
   if(!closed&&ownsGame(game)){report('clan_team_play_terminal_failed');block(game,{at:lastAt,wall:lastWall});}
  });
 }
 function finish(game,result,time){
  game.result=verifiedResult(result);
  if(!game.result){report('clan_team_play_invalid_final');return abortGame(game,time);}
  if(matchStore)persistTerminal(game,'finish',time);
  else closeResult(game,'finished',time);
 }
 function abortGame(game,time){
  if(matchStore)persistTerminal(game,'abort',time);
  else dropGame(game,time);
 }
 function pulse(){
  if(closed)return;
  let time;
  try{time=clock();}catch{report('clan_team_play_clock_unavailable');return;}
  prune(time);
  for(const game of active.values()){
   if(game.phase!=='running'){
    if(game.phase==='blocked'&&time.at>=game.until)dropGame(game,time);
    continue;
   }
   if(time.at>game.until){abortGame(game,time);report('clan_team_play_match_timeout');continue;}
   try{
    const phase=game.sim.advance(time.at);
    const frame=game.sim.snapshot();
    if(phase==='finished'){finish(game,frame.result,time);continue;}
    if(frame.tick===game.frame.tick&&frame.countdownTicksLeft===game.frame.countdownTicksLeft)continue;
    game.frame=publicFrame(frame);
    for(const id of game.seats.keys())publish(id,time);
   }catch{abortGame(game,time);report('clan_team_play_tick_failed');}
  }
 }
 const timer=schedule(pulse,CLAN_TEAM_PLAY_TICK_MS);
 timer?.unref?.();
 function close(){
  if(closed)return;
  closed=true;stopSchedule(timer);
  for(const abort of timedReads)abort();
  for(const group of subscriptions.values())group.clear();
  subscriptions.clear();numSubscribers=0;readyFlights.clear();results.clear();
  consumed.clear();byAccount.clear();active.clear();pendingByAccount.clear();pending.clear();
 }
 return Object.freeze({view,ready,cancel,input,subscribe,close});
}
