import {createHash,randomBytes} from 'node:crypto';
import {createRankedSimulation} from './ranked-simulation.mjs';
import {RANKED_RULES,rankedMmrSettlement} from './ranked-policy.mjs';

const proposalIdValid=id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id);
const seasonIdValid=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(id);
const accountValid=id=>Number.isSafeInteger(id)&&id>0;
const clockDefault=()=>Math.floor(performance.now());
const seedDefault=()=>randomBytes(4).readUInt32BE();
const poll=(state,extra={})=>Object.freeze({state,...extra});
const terminalStates=new Set(['rated','void','aborted']);

// Internal, not an API. The caller must reverify both account sessions and
// eligibility before supplying the ready queue's single-use handoff.
export function makeRankedLocalCoordinator({queue,ledger,seasonId,now=clockDefault,makeSeed=seedDefault}={}){
 if(!seasonIdValid(seasonId)||typeof now!=='function'||typeof makeSeed!=='function'||
   [queue?.read,queue?.finishHandoff,ledger?.start,ledger?.read,ledger?.settle].some(x=>typeof x!=='function'))
  throw TypeError('ranked_coordinator_configuration');
 const active=new Map();
 function isExpected(entry,row){
  return row&&row.matchId===entry.matchId&&row.seasonId===seasonId&&
   Array.isArray(row.players)&&row.players.length===2&&
   row.players.every((p,i)=>p.accountId===entry.players[i].accountId);
 }
 function stageReceipt(entry,result,detail){
  const digest=createHash('sha256').update(JSON.stringify([
   RANKED_RULES.version,entry.matchId,seasonId,entry.seed,result,detail
  ])).digest('hex');
  entry.receipt=Object.freeze({result,digest,preview:detail?.preview??null});
  entry.phase='needs_settlement';
 }
 function confirmed(entry,row){
  const {result,digest,preview}=entry.receipt;
  if(!isExpected(entry,row)||!terminalStates.has(row.state)||row.state!==result.kind||
    row.cause!==result.cause||row.winnerAccountId!==result.winnerAccountId||row.receiptDigest!==digest)return null;
  if(result.kind==='rated'&&(!preview||row.players.some((p,i)=>p.delta!==preview[i].delta)))return null;
  if(result.kind!=='rated'&&row.players.some(p=>p.delta!==null))return null;
  if(queue.finishHandoff(entry.proposalId)!==true)throw Error('ranked_queue_handoff_not_held');
  active.delete(entry.proposalId);
  return poll('confirmed',{receipt:row});
 }
 function enableIfExact(entry,row){
  if(!isExpected(entry,row)||row.state!=='started')return poll('start_unconfirmed');
  // The actual durable start values, not the queue's old read, are the
  // authority. If they differ, settle a technical abort; don't start a game
  // that was paired at a stale revision.
  if(row.players.some((p,i)=>p.rating!==entry.players[i].rating||p.revision!==entry.players[i].revision)){
   stageReceipt(entry,{kind:'aborted',cause:'technical_abort',winnerAccountId:null},
    {reason:'stale_matched_revision'});
   return poll('needs_settlement');
  }
  try{
   entry.simulator=createRankedSimulation({seed:entry.seed,now:now(),
    players:entry.players.map(p=>({...p,ready:true}))});
  }catch{
   stageReceipt(entry,{kind:'aborted',cause:'technical_abort',winnerAccountId:null},
    {reason:'spawn_not_confirmed'});
   return poll('needs_settlement');
  }
  entry.phase='running';
  return poll('running',{seats:entry.simulator.seats});
 }
 async function start(handoff,nicks){
  if(!handoff||!proposalIdValid(handoff.proposalId)||handoff.version!==RANKED_RULES.version||
    handoff.arena!==RANKED_RULES.arena||!Array.isArray(handoff.players)||handoff.players.length!==2||
    !Array.isArray(nicks)||nicks.length!==2||
    handoff.players.some((p,i)=>!accountValid(p?.accountId)||!Number.isSafeInteger(p.rating)||
     !Number.isSafeInteger(p.revision)||p.revision<0||typeof nicks[i]!=='string'||!nicks[i]||[...nicks[i]].length>18)||
    handoff.players[0].accountId>=handoff.players[1].accountId)throw TypeError('invalid_ranked_handoff');
  const {proposalId}=handoff;
  if(active.has(proposalId))return poll('already_held');
  if(handoff.players.some(p=>{
   const state=queue.read(p.accountId);
   return state.state!=='handoff'||state.proposalId!==proposalId;
  }))return poll('not_held');
  const seed=makeSeed();
  if(!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw TypeError('invalid_ranked_seed');
  const entry={proposalId,matchId:'rank_'+proposalId,seed,
   players:handoff.players.map(({accountId,rating,revision},i)=>({accountId,rating,revision,nick:nicks[i]})),
   simulator:null,receipt:null,phase:'starting',busy:true};
  active.set(proposalId,entry);
  try{
   const row=await ledger.start({matchId:entry.matchId,seasonId,accountIds:entry.players.map(p=>p.accountId)});
   const answer=enableIfExact(entry,row);
   if(answer.state==='start_unconfirmed')entry.phase=answer.state;
   return answer;
  }catch{
   entry.phase='start_unconfirmed';
   return poll(entry.phase);
  }finally{entry.busy=false;}
 }
 function tick(proposalId,at,event){
  const entry=active.get(proposalId);
  if(entry?.phase!=='running')return poll(entry?.phase??'absent');
  const phase=entry.simulator.advance(at,event);
  const state=entry.simulator.policyState();
  if(state.result){
   const frame=entry.simulator.snapshot();
   const players=entry.simulator.seats.map(({accountId,seatId})=>{
    const actor=frame.players.find(p=>p.id===seatId);
    return {accountId,score:actor.score,alive:actor.alive};
   });
   stageReceipt(entry,state.result,{activeTicks:frame.activeTicks,players,
    simulation:state,preview:rankedMmrSettlement(state)});
   return poll('needs_settlement');
  }
  return poll(phase);
 }
 function input(proposalId,payload,at){
  const entry=active.get(proposalId);
  return entry?.phase==='running'?entry.simulator.input(payload,at):'disabled';
 }
 function view(proposalId){
  const entry=active.get(proposalId);
  return entry?.phase==='running'?poll('running',{snapshot:entry.simulator.snapshot()}):poll(entry?.phase??'absent');
 }
 async function settle(proposalId){
  const entry=active.get(proposalId);
  if(!entry||entry.busy||entry.phase!=='needs_settlement')return poll(entry?.phase??'absent');
  entry.busy=true;
  try{
   const row=await ledger.settle(entry.matchId,entry.receipt.result,entry.receipt.digest);
   const answer=confirmed(entry,row);
   if(answer)return answer;
   entry.phase='settlement_unconfirmed';
   return poll(entry.phase);
  }catch{
   entry.phase='settlement_unconfirmed';
   return poll(entry.phase);
  }finally{entry.busy=false;}
 }
 async function reconcile(proposalId){
  const entry=active.get(proposalId);
  if(!entry||entry.busy||!['start_unconfirmed','settlement_unconfirmed'].includes(entry.phase))
   return poll(entry?.phase??'absent');
  entry.busy=true;
  try{
   const row=await ledger.read(entry.matchId);
   if(!isExpected(entry,row))return poll(entry.phase);
   if(entry.phase==='start_unconfirmed')return enableIfExact(entry,row);
   const answer=confirmed(entry,row);
   if(answer)return answer;
   // An exact checked read of a still-started match lets the caller retry
   // the identical receipt explicitly. Never recreate the start or change
   // the final based on a network timeout.
   if(row.state==='started')entry.phase='needs_settlement';
   return poll(entry.phase);
  }catch{return poll(entry.phase);}
  finally{entry.busy=false;}
 }
 return Object.freeze({start,tick,input,view,settle,reconcile});
}
