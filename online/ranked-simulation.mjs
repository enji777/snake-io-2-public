import {addPlayer,applyInput,makeRoom,resetFood,snapshot as gameSnapshot,step} from './game.mjs';
import {roundRandom} from './rng.mjs';
import {makeRankedDuel,RANKED_RULES,stepRankedDuel} from './ranked-policy.mjs';

export const RANKED_TICK_HZ=25;
export const RANKED_COUNTDOWN_TICKS=RANKED_RULES.countdownMs*RANKED_TICK_HZ/1000;
export const RANKED_ACTIVE_TICKS=RANKED_RULES.activeGameMs*RANKED_TICK_HZ/1000;
const maxTime=Number.MAX_SAFE_INTEGER-RANKED_RULES.reconnectMs;
const only=(value,keys)=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).every(key=>keys.includes(key));
const validTime=now=>Number.isSafeInteger(now)&&now>=0&&now<=maxTime;
const insist=(valid,code)=>{if(!valid)throw new TypeError(code);};
function freezeSnapshot(value){
  if(value!==null&&typeof value==='object'&&!Object.isFrozen(value)){
    for(const child of Object.values(value))freezeSnapshot(child);
    Object.freeze(value);
  }
  return value;
}

/**
 * In-process simulation only. The caller must commit an eligible reserved
 * roster and its seed before use, authenticate the account/seat and supply
 * monotonic whole milliseconds from the owning game clock. No HTTP, storage,
 * recovery, ratings settlement or payout is performed here. Do not expose
 * policyState or the account-to-seat binding to unauthenticated clients.
 */
export function createRankedSimulation({seed,now,players}={}){
  insist(Number.isInteger(seed)&&seed>=0&&seed<=0xffffffff,'invalid_ranked_seed');
  insist(validTime(now),'invalid_ranked_time');
  insist(Array.isArray(players)&&players.length===2,'invalid_ranked_roster');
  const ready=Array.from(players,p=>{
    insist(only(p,['accountId','rating','revision','ready','nick'])&&p.ready===true,'invalid_ranked_ready');
    const {accountId,rating,revision,nick}=p;
    insist(nick===undefined||(typeof nick==='string'&&nick.trim()&&[...nick].length<=18&&
      !/[\p{Cc}\p{Cf}]/u.test(nick)),'invalid_ranked_nick');
    return {accountId,rating,revision,nick};
  }).sort((a,b)=>a.accountId-b.accountId);
  const roster=ready.map(({accountId,rating,revision})=>({accountId,rating,revision}));
  // Validate both account snapshots up front. Start the active evaluator with
  // a new clock once the count-in reaches zero; this state only serves aborts
  // during the countdown, never a rated result.
  let judge=makeRankedDuel({now,players:roster});

  const room=makeRoom('ranked-local',RANKED_RULES.arena,false,false);
  room.random=roundRandom(seed);
  resetFood(room);
  const actors=new Map();
  const seats=Object.freeze(ready.map((p,index)=>{
    const actor=addPlayer(room,p.nick??'Игрок '+(index+1));
    insist(actor.alive===true,'ranked_spawn_failed');
    // Ranked has no spawn or collectible combat benefits.
    actor.shield=0;
    actors.set(p.accountId,actor);
    return Object.freeze({accountId:p.accountId,seatId:actor.id});
  }));

  let countdownTicksLeft=RANKED_COUNTDOWN_TICKS,activeTicks=0,clock=now,phase='countdown',finalSnapshot=null;
  function snapshot(){
    if(finalSnapshot)return finalSnapshot;
    return {
      ...gameSnapshot(room),
      mode:'ranked_duel',ruleVersion:RANKED_RULES.version,phase,
      countdownTicksLeft,activeTicks,activeTicksLeft:RANKED_ACTIVE_TICKS-activeTicks,result:judge.result,
    };
  }
  function finish(state){
    judge=state;
    phase='finished';
    finalSnapshot=freezeSnapshot(snapshot());
    return phase;
  }

  // Runs exactly one 40 ms simulation step. A wall clock jump can resolve
  // a disconnect deadline but can never advance food, movement or the timer
  // by more than one gameplay tick. Never backfill multiple steps to hit
  // the 60 second time limit.
  function advance(at,event={}){
    insist(validTime(at)&&at>=clock,'invalid_ranked_time');
    insist(only(event,['presence','leaveAccountId','authorityLost']),'invalid_ranked_event');
    const {presence=[],leaveAccountId,authorityLost=false}=event;
    insist(typeof authorityLost==='boolean'&&(leaveAccountId===undefined||actors.has(leaveAccountId))&&
      Array.isArray(presence)&&presence.length<=2,'invalid_ranked_event');
    const seen=new Set();
    for(const observation of presence){
      insist(only(observation,['accountId','connected'])&&actors.has(observation.accountId)&&
        !seen.has(observation.accountId)&&typeof observation.connected==='boolean','invalid_ranked_presence');
      seen.add(observation.accountId);
    }
    if(finalSnapshot)return phase;
    clock=at;
    if(authorityLost||phase==='countdown'&&(leaveAccountId!==undefined||presence.some(p=>!p.connected))){
      return finish(stepRankedDuel(judge,{now:at,authorityLost:true}));
    }
    if(phase==='countdown'){
      if(--countdownTicksLeft===0){
        judge=makeRankedDuel({now:at,players:roster});phase='active';
      }
      return phase;
    }
    // The policy gives earlier disconnect deadlines priority over later
    // physics, but physics remains first when the times are exactly equal.
    // Ask the policy whether this dispute was already decisive before the
    // current tick rather than duplicating its presence/deadline rules here.
    if(at>judge.lastAt+1&&stepRankedDuel(judge,{now:at-1}).result){
      return finish(stepRankedDuel(judge,{now:at}));
    }
    step(room,1/RANKED_TICK_HZ,at);
    activeTicks++;
    judge=stepRankedDuel(judge,{now:at,presence,leaveAccountId,physical:{
      timerExpired:activeTicks===RANKED_ACTIVE_TICKS,
      players:seats.map(({accountId})=>{
        const actor=actors.get(accountId);
        return {accountId,alive:actor.alive,score:actor.score};
      }),
    }});
    return judge.result?finish(judge):phase;
  }
  function input(command,at){
    if(phase!=='active')return 'disabled';
    if(!only(command,['accountId','seatId','seq','angle','boost'])||(command.boost!==undefined&&command.boost!==false)||
       !validTime(at)||at<clock)return 'invalid';
    const {accountId,seatId,seq,angle}=command,actor=actors.get(accountId);
    if(!actor||actor.id!==seatId)return 'seat_mismatch';
    if(!actor.alive||judge.players.find(p=>p.accountId===accountId).disconnectedAt!==null)return 'disabled';
    const status=applyInput(actor,{seq,angle,boost:false},at);
    if(status==='limited'||status==='ok')clock=at;
    return status;
  }

  return Object.freeze({seats,advance,input,snapshot,policyState:()=>judge});
}
