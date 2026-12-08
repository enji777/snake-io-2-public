import {
  addPlayer,applyInput,makeRoom,resetFood,respawn,setClanTeamCollisionExemptions,
  snapshot as gameSnapshot,step,
} from './game.mjs';
import {roundRandom} from './rng.mjs';

export const CLAN_TEAM_RULES=Object.freeze({
  version:'clan-team-v1',mode:'clan_scrimmage',arena:'night',tickHz:25,
  countdownTicks:75,activeTicks:3000,respawnTicks:125,teamSize:2,
});
const tickMs=1000/CLAN_TEAM_RULES.tickHz;
const maxTime=Number.MAX_SAFE_INTEGER-tickMs;
const sides=Object.freeze([
  Object.freeze({team:'amber',color:'#f6ac63'}),
  Object.freeze({team:'mint',color:'#7df0b6'}),
]);
const isAccountId=value=>Number.isSafeInteger(value)&&value>0;
const validTime=value=>Number.isSafeInteger(value)&&value>=0&&value<=maxTime;
const shape=(value,required,allowed=required)=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&
  required.every(key=>Object.hasOwn(value,key))&&Object.keys(value).every(key=>allowed.includes(key));
const insist=(valid,code)=>{if(!valid)throw new TypeError(code);};
function normalizeClanId(id){
  if(isAccountId(id))return String(id);
  if(typeof id!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/.test(id))return null;
  if(/^\d+$/.test(id)&&(!/^[1-9]\d*$/.test(id)||!isAccountId(Number(id))))return null;
  return id;
}
function freezeTree(value){
  if(value!==null&&typeof value==='object'&&!Object.isFrozen(value)){
    for(const child of Object.values(value))freezeTree(child);
    Object.freeze(value);
  }
  return value;
}

/**
 * Internal-only unranked 2×2 Night match. The owner must first reserve an
 * already confirmed roster; `ready` represents that server confirmation,
 * never an assertion from an input packet. Retain the returned account to
 * seat mapping privately and authenticate it outside this module. The
 * engine has no admission endpoint, matchmaking, persistence or rewards.
 *
 * The owning game clock calls advance in whole monotonic milliseconds.
 * It advances at most one 40 ms simulation tick per call, with no fast
 * forward after stalls. The timer and respawn count game ticks. The stock
 * food/spawn RNG is seeded; transport seat IDs remain independently random.
 * No boosts or spawn/collectible shields are enabled in these matches.
 */
export function createClanTeamSimulation({seed,now,teams}={}){
  insist(Number.isInteger(seed)&&seed>=0&&seed<=0xffffffff,'invalid_clan_team_seed');
  insist(validTime(now),'invalid_clan_team_time');
  insist(Array.isArray(teams)&&teams.length===2,'invalid_clan_team_roster');
  const clanIds=new Set(),accountIds=new Set();
  const rosters=Array.from(teams,(group,index)=>{
    insist(shape(group,['clanId','players'])&&Array.isArray(group.players)&&group.players.length===CLAN_TEAM_RULES.teamSize,
      'invalid_clan_team_roster');
    const clan=normalizeClanId(group.clanId);
    insist(clan!==null&&!clanIds.has(clan),'invalid_clan_team_clans');
    clanIds.add(clan);
    const ready=Array.from(group.players,p=>{
      insist(shape(p,['accountId','ready'],['accountId','ready','nick'])&&p.ready===true&&isAccountId(p.accountId),
        'invalid_clan_team_ready');
      const {accountId,nick}=p;
      insist(!accountIds.has(accountId),'duplicate_clan_team_account');
      accountIds.add(accountId);
      insist(nick===undefined||(typeof nick==='string'&&nick.trim()&&[...nick].length<=18&&
        !/[\p{Cc}\p{Cf}]/u.test(nick)),'invalid_clan_team_nick');
      return {accountId,nick};
    }).sort((a,b)=>a.accountId-b.accountId);
    return {side:sides[index],ready};
  });
  const room=makeRoom('clan-team-local',CLAN_TEAM_RULES.arena,false,false);
  room.random=roundRandom(seed);
  resetFood(room);
  const actors=new Map();
  const actorBySeat=new Map();
  const seats=Object.freeze(rosters.flatMap(({side,ready},teamIndex)=>ready.map((p,index)=>{
    const actor=addPlayer(room,p.nick??'Игрок '+(teamIndex*CLAN_TEAM_RULES.teamSize+index+1));
    insist(actor.alive===true,'clan_team_spawn_failed');
    actor.shield=0;
    actor.color=side.color;
    const slot={actor,side,teamIndex,food:0,respawnAt:null};
    actors.set(p.accountId,slot);
    actorBySeat.set(actor.id,slot);
    return Object.freeze({accountId:p.accountId,seatId:actor.id,team:side.team});
  })));
  setClanTeamCollisionExemptions(room,sides.map(side=>seats.filter(s=>s.team===side.team).map(s=>s.seatId)));

  const scores=[0,0];
  let phase='countdown',clock=now,nextTickAt=now+tickMs,countdown=CLAN_TEAM_RULES.countdownTicks,final=null;
  function scoreboard(){
    return sides.map((side,i)=>({...side,score:scores[i]}));
  }
  function frame(result=null){
    if(final)return final;
    const state=gameSnapshot(room);
    return {
      ...state,mode:CLAN_TEAM_RULES.mode,ruleVersion:CLAN_TEAM_RULES.version,phase,
      countdownTicksLeft:countdown,activeTicks:state.tick,activeTicksLeft:CLAN_TEAM_RULES.activeTicks-state.tick,
      teams:scoreboard(),
      players:state.players.map(player=>{
        const {side,food,respawnAt}=actorBySeat.get(player.id);
        return {...player,team:side.team,foodContribution:food,
          respawnTicksLeft:phase!=='active'||respawnAt===null?null:Math.max(0,respawnAt-state.tick)};
      }),
      result,
    };
  }
  function advance(at){
    insist(validTime(at)&&at>=clock,'invalid_clan_team_time');
    if(final)return phase;
    clock=at;
    if(at<nextTickAt)return phase;
    nextTickAt=at+tickMs;
    if(phase==='countdown'){
      if(--countdown===0)phase='active';
      return phase;
    }
    const next=room.tick+1;
    const before=[];
    for(const slot of actors.values()){
      const {actor,respawnAt}=slot;
      if(!actor.alive&&respawnAt!==null&&next>=respawnAt&&respawn(room,actor)){
        actor.shield=0;
        slot.respawnAt=null;
      }
      before.push(actor.score);
    }
    step(room,1/CLAN_TEAM_RULES.tickHz,at);
    let i=0;
    for(const slot of actors.values()){
      const gained=slot.actor.score-before[i++];
      slot.food+=gained;
      scores[slot.teamIndex]+=gained;
      if(!slot.actor.alive&&slot.respawnAt===null)slot.respawnAt=room.tick+CLAN_TEAM_RULES.respawnTicks;
    }
    if(room.tick===CLAN_TEAM_RULES.activeTicks){
      phase='finished';
      final=freezeTree(frame({cause:'time',winner:scores[0]===scores[1]?null:sides[scores[0]>scores[1]?0:1].team,
        teams:scoreboard()}));
    }
    return phase;
  }
  function input(command,at){
    if(phase!=='active')return 'disabled';
    if(!shape(command,['accountId','seatId','seq','angle'],['accountId','seatId','seq','angle','boost'])||
      (command.boost!==undefined&&command.boost!==false)||!validTime(at)||at<clock)return 'invalid';
    const {accountId,seatId,seq,angle}=command,slot=actors.get(accountId);
    if(!slot||slot.actor.id!==seatId)return 'seat_mismatch';
    if(!slot.actor.alive)return 'disabled';
    const outcome=applyInput(slot.actor,{seq,angle,boost:false},at);
    if(outcome==='limited'||outcome==='ok')clock=at;
    return outcome;
  }
  return Object.freeze({seats,advance,input,snapshot:()=>frame()});
}
