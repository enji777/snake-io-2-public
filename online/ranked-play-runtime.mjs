import {makeRankedLocalCoordinator} from './ranked-local-coordinator.mjs';
import {RANKED_RULES} from './ranked-policy.mjs';
import {RANKED_TICK_HZ} from './ranked-simulation.mjs';

export const RANKED_PLAY_TICK_MS=1000/RANKED_TICK_HZ;
export const RANKED_PLAY_MAX_MATCHES=128;
export const RANKED_PLAY_MAX_SUBSCRIBERS=256;
const RECOVERY_MAX_READS=4;
const RECOVERY_MAX_WRITES=2; // The second requires an exact still-started read.
const maxTime=Number.MAX_SAFE_INTEGER-300_000;
const account=id=>Number.isSafeInteger(id)&&id>0;
const bounded=(value,lo,hi)=>Number.isSafeInteger(value)&&value>=lo&&value<=hi;
const opaque=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const matchKey=value=>typeof value==='string'&&/^rank_[a-f0-9]{64}$/.test(value);
const callable=value=>typeof value==='function';
const defaultClock=()=>Math.floor(performance.now());
const ensure=(value,reason)=>{if(!value)throw TypeError(reason);};
const idle=Object.freeze({state:'idle'});
const blocked=Object.freeze({state:'blocked'});
const dto=(state,extra)=>Object.freeze({state,...extra});

function frozenFrame(snapshot){
  // Deliberate projection: no raw simulator policy, account data, combat
  // benefits, private headers, unpublished receipt, or extra future fields.
  const {tick,arena,world,food,mode,ruleVersion,phase,countdownTicksLeft,
    activeTicks,activeTicksLeft,players}=snapshot;
  return Object.freeze({tick,arena,world:Object.freeze({width:world.width,height:world.height}),
    food:Object.freeze(food.map(([x,y])=>Object.freeze([x,y]))),mode,ruleVersion,phase,
    countdownTicksLeft,activeTicks,activeTicksLeft,
    players:Object.freeze(players.map(({id,nick,color,alive,score,heading,turn,boost,ack,bodySerial,x,y,body,defeat})=>
      Object.freeze({id,nick,color,alive,score,heading,turn,boost,ack,bodySerial,x,y,
        body:Object.freeze(body.map(([xx,yy])=>Object.freeze([xx,yy]))),...(defeat?{defeat}:{})}))),
  });
}
function displayName(identity,index){
  const valid=typeof identity.name==='string'?Array.from(identity.name.replace(/[\p{Cc}\p{Cf}]/gu,'').trim())
    .slice(0,18).join(''):'';
  return valid||'Игрок '+(index+1);
}

/**
 * Explicit local-only player-facing runtime. The transport must authenticate
 * accountId and keep each authorized stream bound to that account; neither
 * credentials nor externally supplied eligibility enter this object. One
 * interval owns all 25 Hz physics, and reconciliation never releases an
 * uncertain reservation merely because time elapsed or subscribers vanished.
 */
export function makeRankedPlayRuntime({ledger,seasonId,now=defaultClock,makeSeed,
  maxMatches=32,maxSubscribers=RANKED_PLAY_MAX_SUBSCRIBERS,maxPerAccount=4,
  resultTtlMs=120_000,connectGraceMs=10_000,schedule=setInterval,cancel=clearInterval,onError=()=>{},
}={}){
 ensure([ledger?.start,ledger?.read,ledger?.settle,now,schedule,cancel,onError].every(callable)&&
  typeof seasonId==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(seasonId)&&
  (makeSeed===undefined||callable(makeSeed))&&bounded(maxMatches,1,RANKED_PLAY_MAX_MATCHES)&&
  bounded(maxSubscribers,1,RANKED_PLAY_MAX_SUBSCRIBERS)&&bounded(maxPerAccount,1,16)&&
  bounded(resultTtlMs,40,300_000)&&bounded(connectGraceMs,40,30_000),'ranked_play_configuration');
 const active=new Map(),assignments=new Map(),subscriptions=new Map(),results=new Map();
 let closed=false,totalSubscribers=0,lastAt=-1;
 function clock(){
   const value=now();
   ensure(bounded(value,0,maxTime)&&value>=lastAt,'invalid_ranked_play_clock');
   lastAt=value;
   return value;
 }
 const currentSet=id=>subscriptions.get(id);
 const connected=id=>(currentSet(id)?.listeners.size??0)>0;
 function safeError(reason){
   try{onError(new Error(reason));}catch{/* Logging cannot affect the game. */}
 }
 function scoped(id,at){
   const entry=assignments.get(id);
   if(entry){
     if(entry.phase==='running')return dto('running',{matchId:entry.matchId,
       seatId:entry.seats.get(id),snapshot:entry.frame});
     return dto(entry.phase==='settling'?'settling':'blocked',{matchId:entry.matchId});
   }
   const retained=results.get(id);
   return retained&&at<retained.expires?retained.view:idle;
 }
 function view(id){
   ensure(account(id),'invalid_ranked_account');
   return closed?idle:scoped(id,clock());
 }
 function removeListener(id,group,listener){
   if(!group.listeners.delete(listener))return;
   totalSubscribers--;
   if(!group.listeners.size&&subscriptions.get(id)===group)subscriptions.delete(id);
 }
 function notify(id,at){
   const group=currentSet(id);
   if(!group)return;
   const next=scoped(id,at);
   for(const listener of [...group.listeners]){
     if(!group.listeners.has(listener))continue;
     try{listener(next);}catch{removeListener(id,group,listener);}
   }
 }
 function announce(entry,at){
   for(const {accountId} of entry.players)notify(accountId,at);
 }
 function subscribe(id,listener){
   ensure(account(id)&&callable(listener),'invalid_ranked_subscriber');
   if(closed||totalSubscribers>=maxSubscribers)return null;
   let group=currentSet(id);
   if(group?.listeners.size>=maxPerAccount)return null;
   const at=clock();
   if(!group){group={since:at,listeners:new Set()};subscriptions.set(id,group);}
   // Multiple callers may pass the same function; each subscription is a
   // separate lease and closing any one cannot disconnect another.
   const wrapped=value=>listener(value);
   group.listeners.add(wrapped);totalSubscribers++;
   const unsubscribe=()=>removeListener(id,group,wrapped);
   try{wrapped(scoped(id,at));}catch{unsubscribe();return null;}
   return unsubscribe;
 }
 function updateFrame(entry){
   const result=entry.coordinator.view(entry.proposalId);
   if(result.state!=='running'||result.snapshot.phase==='finished')
     throw Error('ranked_live_frame_unavailable');
   entry.frame=frozenFrame(result.snapshot);
 }
 function retire(entry,at,receipt){
   active.delete(entry.proposalId);
   const maxResults=maxMatches*4;
   // Set both perspectives before publishing either. Neither contains the
   // peer's account ID, MMR, delta, or any provisional simulation result.
   for(const [index,{accountId,rating}] of entry.players.entries()){
     assignments.delete(accountId);
     results.delete(accountId);
     const rated=receipt.state==='rated',delta=rated?receipt.players[index].delta:null;
     const outcome=rated?(receipt.winnerAccountId===null?'draw':
       receipt.winnerAccountId===accountId?'win':'loss'):receipt.state;
     const result=Object.freeze({outcome,cause:receipt.cause,delta,ratingAfter:rated?rating+delta:null});
     const seatId=entry.seats?.get(accountId);
     results.set(accountId,{expires:at+resultTtlMs,view:dto('confirmed',{matchId:entry.matchId,
       ...(seatId?{seatId}:{}),result})});
   }
   const evicted=[];
   while(results.size>maxResults){
     const id=results.keys().next().value;
     results.delete(id);evicted.push(id);
   }
   announce(entry,at);
   for(const id of evicted)notify(id,at);
 }
 function block(entry,at){
   entry.frame=null;entry.phase='blocked';entry.action=null;
   announce(entry,at);
 }
 function consume(entry,reply,at){
   if(closed||active.get(entry.proposalId)!==entry)return;
   switch(reply?.state){
     case 'running':
       if(!Array.isArray(reply.seats)||reply.seats.length!==2)throw Error('ranked_seat_unconfirmed');
       entry.seats=new Map(reply.seats.map(({accountId,seatId})=>[accountId,seatId]));
       if(entry.players.some(p=>typeof entry.seats.get(p.accountId)!=='string'))throw Error('ranked_seat_unconfirmed');
       entry.phase='running';entry.action=null;entry.reads=0;entry.armed=false;entry.connectBefore=at+connectGraceMs;
       entry.lastConnected=new Map();
       updateFrame(entry);announce(entry,at);
       break;
     case 'needs_settlement':
       if(entry.writes>=RECOVERY_MAX_WRITES){block(entry,at);break;}
       entry.phase='settling';entry.frame=null;entry.action='settle';entry.dueAt=at;
       announce(entry,at);
       break;
     case 'start_unconfirmed':
     case 'settlement_unconfirmed':
       if(entry.reads>=RECOVERY_MAX_READS){block(entry,at);break;}
       entry.phase=reply.state==='start_unconfirmed'?'blocked':'settling';
       entry.action='reconcile';entry.dueAt=at+250*(2**entry.reads);
       announce(entry,at);
       break;
     case 'confirmed':
       retire(entry,at,reply.receipt);
       break;
     default:
       block(entry,at);
   }
 }
 function service(entry,at){
   if(entry.busy||entry.action===null||at<entry.dueAt)return;
   const action=entry.action;
   entry.busy=true;entry.action=null;
   if(action==='settle')entry.writes++;
   else entry.reads++;
   void entry.coordinator[action](entry.proposalId).then(reply=>{
     if(!closed)consume(entry,reply,clock());
   }).catch(()=>{
     if(!closed&&active.get(entry.proposalId)===entry){safeError('ranked_play_reconcile_failed');block(entry,lastAt);}
   }).finally(()=>{entry.busy=false;});
 }
 function advance(entry,at){
   const presence=[];
   const ids=entry.players.map(p=>p.accountId);
   const leaveAccountId=entry.surrender;
   let authorityLost=false;
   if(!entry.armed&&leaveAccountId===undefined){
     const ready=ids.every(id=>connected(id)&&currentSet(id).since<=entry.connectBefore);
     if(ready){
       entry.armed=true;
       for(const id of ids)entry.lastConnected.set(id,true);
     }else if(at<entry.connectBefore)return; // Wait for authenticated arena streams.
     else authorityLost=true; // No one gains rating for a failed count-in.
   }
   if(entry.armed){
     for(const id of ids){
       const live=connected(id);
       if(entry.lastConnected.get(id)!==live){
         entry.lastConnected.set(id,live);presence.push({accountId:id,connected:live});
       }
     }
   }
   // Only the owning cadence samples connection transitions and advances
   // physics. An overlapping stream never yields false last-subscriber loss.
   const result=entry.coordinator.tick(entry.proposalId,at,{presence,authorityLost,
     ...(leaveAccountId===undefined?{}:{leaveAccountId})});
   if(result.state==='active'||result.state==='countdown'){
     updateFrame(entry);announce(entry,at);
   }else consume(entry,result,at);
 }
 function pulse(){
   if(closed)return;
   let at;
   try{at=clock();}catch{safeError('ranked_play_clock_unavailable');return;}
   for(const [id,retained] of results){
     if(at>=retained.expires){results.delete(id);notify(id,at);}
   }
   for(const entry of active.values()){
     if(entry.busy)continue;
     try{
       if(entry.phase==='running')advance(entry,at);
       else service(entry,at);
     }catch{
       safeError('ranked_play_tick_failed');block(entry,at);
     }
   }
 }

 async function start(handoff,{queue,identities}={}){
   if(closed)return blocked;
   ensure(handoff?.version===RANKED_RULES.version&&handoff.arena===RANKED_RULES.arena&&
     opaque(handoff.proposalId)&&Array.isArray(handoff.players)&&handoff.players.length===2&&
     Array.isArray(identities)&&identities.length===2&&[queue?.read,queue?.finishHandoff].every(callable),
     'invalid_ranked_play_handoff');
   const {proposalId}=handoff;
   const players=Array.from(handoff.players,(p,i)=>{
     ensure(account(p?.accountId)&&Number.isSafeInteger(p.rating)&&Number.isSafeInteger(p.revision)&&
       p.revision>=0&&identities[i]?.accountId===p.accountId,'invalid_ranked_play_identity');
     return Object.freeze({accountId:p.accountId,rating:p.rating,revision:p.revision});
   });
   ensure(players[0].accountId<players[1].accountId,'invalid_ranked_play_roster');
   const held=active.get(proposalId);
   if(held)return held.queue===queue&&players.every((p,i)=>p.accountId===held.players[i].accountId&&
     p.rating===held.players[i].rating&&p.revision===held.players[i].revision)?view(players[0].accountId):blocked;
   if(!players.every(p=>{
     const status=queue.read(p.accountId);
     return status.state==='handoff'&&status.proposalId===proposalId;
   }))return blocked;
   if(active.size>=maxMatches||players.some(p=>assignments.has(p.accountId))){
     // This exact handed-off proposal has not reached a durable call.
     queue.finishHandoff(proposalId);
     return blocked;
   }
   const coordinator=makeRankedLocalCoordinator({queue,ledger,seasonId,now:clock,...(makeSeed?{makeSeed}:{})});
   const entry={proposalId,matchId:'rank_'+proposalId,players,coordinator,queue,
     phase:'starting',busy:true,action:null,reads:0,writes:0};
   active.set(proposalId,entry);
   for(const {accountId} of players){results.delete(accountId);assignments.set(accountId,entry);}
   try{
     const reply=await coordinator.start(handoff,identities.map(displayName));
     if(!closed)consume(entry,reply,clock());
   }catch{
     if(!closed){safeError('ranked_play_start_failed');block(entry,lastAt);}
   }finally{entry.busy=false;}
   return closed?blocked:view(players[0].accountId);
 }
 function input(id,matchId,command){
   ensure(account(id),'invalid_ranked_account');
   if(closed)return 'disabled';
   const entry=assignments.get(id);
   if(!matchKey(matchId)||!entry||entry.matchId!==matchId)return 'match_mismatch';
   if(!command||typeof command!=='object'||Array.isArray(command)||Object.keys(command).length!==2||
     !Object.hasOwn(command,'seq')||!Object.hasOwn(command,'angle')||
     !Number.isSafeInteger(command.seq)||command.seq<1||!Number.isFinite(command.angle)||
     Math.abs(command.angle)>Math.PI)return 'invalid';
   if(entry.phase!=='running'||!entry.armed||entry.surrender!==undefined||!connected(id))return 'disabled';
   return entry.coordinator.input(entry.proposalId,
     {accountId:id,seatId:entry.seats.get(id),seq:command.seq,angle:command.angle},clock());
 }
 function leave(id,matchId){
   ensure(account(id),'invalid_ranked_account');
   if(closed)return 'disabled';
   const entry=assignments.get(id);
   if(!matchKey(matchId)||!entry||entry.matchId!==matchId)return 'match_mismatch';
   if(entry.phase!=='running'||entry.surrender!==undefined)return 'disabled';
   entry.surrender=id;
   return 'ok';
 }

 const timer=schedule(pulse,RANKED_PLAY_TICK_MS);
 timer?.unref?.();
 function close(){
   if(closed)return;
   closed=true;
   cancel(timer);
   // Authority recovery, not an expired client-side timer, decides what
   // happened to any reservations whose durable outcome is still unknown.
   for(const group of subscriptions.values())group.listeners.clear();
   subscriptions.clear();active.clear();assignments.clear();results.clear();
   totalSubscribers=0;
 }
 return Object.freeze({start,view,input,leave,subscribe,close});
}
