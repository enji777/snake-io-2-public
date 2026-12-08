// Server-only rules for SPEC-1.0 §17.2. These calculations are not an
// admission API or a final receipt. Use only authoritative input, then
// persist an owner-epoch-checked result before applying either rating.
export const RANKED_RULES=Object.freeze({
  version:'ranked-duel-v1',arena:'night',eligiblePriorMatches:10,
  readyMs:10_000,countdownMs:3_000,activeGameMs:60_000,reconnectMs:15_000,
  initialMmr:1_000,k:24,calibrationMatches:10,
  searchInitialMmr:100,searchStepMmr:50,searchStepMs:15_000,searchMaximumMmr:400,
  searchOfferQuickMs:90_000,
});

const maxTime=Number.MAX_SAFE_INTEGER-RANKED_RULES.reconnectMs;
const isAccountId=value=>Number.isSafeInteger(value)&&value>0;
const isCount=value=>Number.isSafeInteger(value)&&value>=0;
const isTime=value=>isCount(value)&&value<=maxTime;
const isFlag=value=>typeof value==='boolean';
const isRecord=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const only=(value,keys)=>isRecord(value)&&Object.keys(value).every(key=>keys.includes(key));
const insist=(valid,code)=>{if(!valid)throw new TypeError(code);};
const ordered=(a,b)=>a.accountId-b.accountId;

function roster(input){
  insist(Array.isArray(input)&&input.length===2,'invalid_ranked_roster');
  const players=Array.from(input,player=>{
    insist(only(player,['accountId','rating','revision'])&&isAccountId(player.accountId)&&
      Number.isSafeInteger(player.rating)&&isCount(player.revision),'invalid_ranked_player');
    const {accountId,rating,revision}=player;
    return Object.freeze({accountId,rating,revision,disconnectedAt:null});
  }).sort(ordered);
  insist(players[0].accountId!==players[1].accountId,'duplicate_ranked_account');
  return players;
}

function stateWith({startedAt,lastAt,players,result}){
  return Object.freeze({version:RANKED_RULES.version,startedAt,lastAt,players:Object.freeze(players),result});
}

/** Start while both enrolled players are confirmed present and active. */
export function makeRankedDuel({now,players}={}){
  insist(isTime(now),'invalid_ranked_time');
  return stateWith({startedAt:now,lastAt:now,players:roster(players),result:null});
}

const ratedCauses=['eliminated','simultaneous_death','time','forfeit_leave','forfeit_disconnect'];
function validResult(result,ids){
  if(result===null)return true;
  if(!only(result,['kind','cause','winnerAccountId']))return false;
  const {kind,cause,winnerAccountId:winner}=result;
  if(kind==='void')return cause==='double_disconnect_void'&&winner===null;
  if(kind==='aborted')return cause==='technical_abort'&&winner===null;
  if(kind!=='rated'||!ratedCauses.includes(cause))return false;
  if(cause==='simultaneous_death')return winner===null;
  return ids.includes(winner)||(cause==='time'&&winner===null);
}

function validState(state){
  if(!only(state,['version','startedAt','lastAt','players','result'])||state.version!==RANKED_RULES.version||
     !isTime(state.startedAt)||!isTime(state.lastAt)||state.lastAt<state.startedAt||
     !Array.isArray(state.players)||state.players.length!==2)return false;
  if(![state.players[0],state.players[1]].every(player=>only(player,['accountId','rating','revision','disconnectedAt'])&&
    isAccountId(player.accountId)&&Number.isSafeInteger(player.rating)&&isCount(player.revision)&&
    (player.disconnectedAt===null||isTime(player.disconnectedAt)&&player.disconnectedAt>=state.startedAt&&
      player.disconnectedAt<=state.lastAt)))return false;
  return ordered(...state.players)<0&&validResult(state.result,state.players.map(x=>x.accountId));
}

const final=(kind,cause,winnerAccountId=null)=>Object.freeze({kind,cause,winnerAccountId});
const deadline=player=>player.disconnectedAt===null?null:player.disconnectedAt+RANKED_RULES.reconnectMs;
function isExpired(player,now,inclusive=true){
  const at=deadline(player);
  return at!==null&&(inclusive?now>=at:now>at);
}
function deadlineResult(players,now,inclusive=true){
  const [a,b]=players;
  if(a.disconnectedAt!==null&&b.disconnectedAt!==null){
    return isExpired(a,now,inclusive)&&isExpired(b,now,inclusive)?final('void','double_disconnect_void'):null;
  }
  if(isExpired(a,now,inclusive))return final('rated','forfeit_disconnect',b.accountId);
  if(isExpired(b,now,inclusive))return final('rated','forfeit_disconnect',a.accountId);
  return null;
}

function physicalResult(physical,ids){
  if(physical===undefined)return null;
  insist(only(physical,['timerExpired','players'])&&isFlag(physical.timerExpired)&&
    Array.isArray(physical.players)&&physical.players.length===2,'invalid_ranked_observation');
  const observed=Array.from(physical.players,p=>{
    insist(only(p,['accountId','alive','score'])&&ids.includes(p.accountId)&&isFlag(p.alive)&&isCount(p.score),
      'invalid_ranked_observation');
    return p;
  }).sort(ordered);
  const [a,b]=observed;
  insist(a.accountId!==b.accountId,'invalid_ranked_observation');
  if(!a.alive&&!b.alive)return final('rated','simultaneous_death');
  if(a.alive!==b.alive)return final('rated','eliminated',a.alive?a.accountId:b.accountId);
  if(!physical.timerExpired)return null;
  return final('rated','time',a.score===b.score?null:a.score>b.score?a.accountId:b.accountId);
}

function presenceByAccount(presence,ids){
  insist(Array.isArray(presence)&&presence.length<=2,'invalid_ranked_presence');
  const seen=new Map();
  for(const entry of presence){
    insist(only(entry,['accountId','connected'])&&ids.includes(entry.accountId)&&
      isFlag(entry.connected)&&!seen.has(entry.accountId),'invalid_ranked_presence');
    seen.set(entry.accountId,entry.connected);
  }
  return seen;
}

/**
 * Apply one authoritative observation. Provide connection changes for both
 * sides in a single batch if observed at the same instant. Repeated absence
 * does not renew a deadline. An explicit leave is one ordered server action
 * per step; it is not guessed from a socket close. Physics time is reported by
 * the simulation, not derived from this monotonic reconnect clock.
 *
 * A caller recovering without a durable final uses a fresh active state and
 * the authorityLost event. This evaluator does not prove a durable commit.
 */
export function stepRankedDuel(state,observation){
  insist(validState(state),'invalid_ranked_state');
  insist(only(observation,['now','physical','presence','leaveAccountId','authorityLost']),'invalid_ranked_event');
  const {now,physical,presence=[],leaveAccountId,authorityLost=false}=observation;
  insist(isTime(now)&&now>=state.lastAt,'invalid_ranked_time');
  insist(isFlag(authorityLost),'invalid_ranked_event');
  const ids=state.players.map(x=>x.accountId);
  insist(leaveAccountId===undefined||ids.includes(leaveAccountId),'invalid_ranked_leave');
  const seen=presenceByAccount(presence,ids);
  const observed=physicalResult(physical,ids);
  if(state.result!==null)return state;
  if(authorityLost){
    return stateWith({startedAt:state.startedAt,lastAt:now,players:state.players.slice(),
      result:final('aborted','technical_abort')});
  }
  // A prior, already-decisive deadline cannot be turned into a win by
  // a later physical observation when a tick was delayed. At an equal
  // timestamp physics still comes first, then the batch of presence changes.
  const priorDeadline=deadlineResult(state.players,now,false);
  if(priorDeadline||observed)return stateWith({startedAt:state.startedAt,lastAt:now,players:state.players.slice(),
    result:priorDeadline??observed});
  if(leaveAccountId!==undefined)return stateWith({startedAt:state.startedAt,lastAt:now,players:state.players.slice(),
    result:final('rated','forfeit_leave',ids.find(id=>id!==leaveAccountId))});

  const players=state.players.map(player=>{
    const connected=seen.get(player.accountId);
    let disconnectedAt=player.disconnectedAt;
    if(connected===false&&disconnectedAt===null)disconnectedAt=now;
    else if(connected===true&&!isExpired(player,now))disconnectedAt=null;
    return Object.freeze({...player,disconnectedAt});
  });
  return stateWith({startedAt:state.startedAt,lastAt:now,players,result:deadlineResult(players,now)});
}

/** Return paired CAS inputs, never partial deltas or a wallet/XP operation. */
export function rankedMmrSettlement(state){
  insist(validState(state),'invalid_ranked_state');
  if(state.result?.kind!=='rated')return null;
  const [a,b]=state.players;
  const scoreA=state.result.winnerAccountId===null?.5:Number(state.result.winnerAccountId===a.accountId);
  const expectedA=1/(1+10**((b.rating-a.rating)/400));
  const deltaA=Math.round(RANKED_RULES.k*(scoreA-expectedA))||0;
  return Object.freeze([a,b].map((player,i)=>{
    const delta=i===0?deltaA:(-deltaA||0);
    const {accountId,rating:before,revision}=player,after=before+delta;
    insist(Number.isSafeInteger(after)&&Number.isSafeInteger(revision+1),'ranked_rating_overflow');
    return Object.freeze({accountId,revisionBefore:revision,revisionAfter:revision+1,ratingBefore:before,ratingAfter:after,delta});
  }));
}

export function rankedCalibration(completedRatedMatches){
  insist(isCount(completedRatedMatches),'invalid_ranked_match_count');
  return completedRatedMatches<RANKED_RULES.calibrationMatches;
}

export function rankedSearchWindow(waitMs){
  insist(isCount(waitMs),'invalid_ranked_wait');
  const range=Math.min(RANKED_RULES.searchMaximumMmr,RANKED_RULES.searchInitialMmr+
    Math.floor(waitMs/RANKED_RULES.searchStepMs)*RANKED_RULES.searchStepMmr);
  return Object.freeze({range,offerQuickChoice:waitMs>=RANKED_RULES.searchOfferQuickMs});
}

/**
 * Choose the earliest compatible other account. Both tickets must accept
 * the rating distance with their current windows. Equal enqueued times use
 * account ID as a reproducible tie-break, not caller/transport ordering.
 */
export function findRankedOpponent(subject,queue,now){
  insist(isTime(now)&&Array.isArray(queue),'invalid_ranked_queue');
  const valid=ticket=>only(ticket,['accountId','rating','enqueuedAt'])&&isAccountId(ticket.accountId)&&
    Number.isSafeInteger(ticket.rating)&&isTime(ticket.enqueuedAt)&&ticket.enqueuedAt<=now;
  insist(valid(subject),'invalid_ranked_ticket');
  const range=rankedSearchWindow(now-subject.enqueuedAt).range,seen=new Set();
  let best=null;
  for(const ticket of queue){
    insist(valid(ticket)&&!seen.has(ticket.accountId),'invalid_ranked_ticket');
    seen.add(ticket.accountId);
    if(ticket.accountId===subject.accountId)continue;
    const otherRange=rankedSearchWindow(now-ticket.enqueuedAt).range;
    if(Math.abs(ticket.rating-subject.rating)>Math.min(range,otherRange))continue;
    if(!best||ticket.enqueuedAt<best.enqueuedAt||
      (ticket.enqueuedAt===best.enqueuedAt&&ticket.accountId<best.accountId))best=ticket;
  }
  return best?Object.freeze({...best}):null;
}
