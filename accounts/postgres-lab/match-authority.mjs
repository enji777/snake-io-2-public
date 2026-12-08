import {randomUUID} from 'node:crypto';
import {canonicalStart} from '../match-lifecycle.mjs';
import {canonicalFinal,DAILY_REWARD_POLICY} from '../match-final.mjs';

const LOST_DB_CODES=new Set(['57P01','57P02','57P03','08000','08003','08006','ECONNRESET','EPIPE']);

// The watchdog is deliberately local: a silent TCP connection can't deliver a
// PostgreSQL statement_timeout. Healthy writes still require the SQL fence.
export async function claimPostgresMatchAuthority(pool,{
 onError,onAuthorityLost,authorityProbeIntervalMs=2000,authorityProbeTimeoutMs=6000,authorityStartupTimeoutMs=6000
}={}){
 const max=Number(pool?.options?.max);
 if(!Number.isInteger(max)||max<2)throw RangeError('match_authority_requires_pool_capacity');
 if(![authorityProbeIntervalMs,authorityProbeTimeoutMs].every(ms=>Number.isSafeInteger(ms)&&ms>=25&&ms<=30000))
  throw RangeError('invalid_authority_probe_window');
 if(!Number.isSafeInteger(authorityStartupTimeoutMs)||authorityStartupTimeoutMs<25||authorityStartupTimeoutMs>30000)
  throw RangeError('invalid_authority_startup_timeout');
 const epoch=randomUUID(),expiresAt=performance.now()+authorityStartupTimeoutMs;
 let holder,startupTimer,startupPhase='connect';
 let lost=false,closed=false,acquired=false,pid,nextProbe,deadline,startupExpired=false;
 const pending=[];
 let queryRunning=false;
 const authorityLost=()=>Error('authority_lost');
 const startupError=()=>Object.assign(new Error('authority_startup_timeout'),{phase:startupPhase});
 const expired=()=>startupExpired||performance.now()>=expiresAt;
 const startupDeadline=new Promise((_,reject)=>{
  startupTimer=setTimeout(()=>{startupExpired=true;reject(startupError());},authorityStartupTimeoutMs);
 });
 const clearWatchdog=()=>{clearTimeout(nextProbe);clearTimeout(deadline);};
 function rejectPending(){
  for(const entry of pending.splice(0))entry.reject(authorityLost());
 }
 // Only one caller can enter pg Client.query on the reserved socket. The
 // operation includes its fence checks: never dispatch a successor before
 // the previous operation has handled an owner error or mismatched PID.
 async function dispatch(){
  if(queryRunning||lost||closed||!pending.length)return;
  const {run,resolve,reject}=pending.shift();
  queryRunning=true;
  try{
   const result=await run();
   if(lost||closed)throw authorityLost();
   resolve(result);
  }
  catch(error){reject(error);}
  finally{queryRunning=false;void dispatch();}
 }
 function enqueue(run){
  if(lost||closed)return Promise.reject(authorityLost());
  // Match starts/aborts and pending finals are already bounded by the room
  // admission path. A new overflow rejection here would look like an
  // unconfirmed durable start to the caller, even before any query ran.
  return new Promise((resolve,reject)=>{
   pending.push({run,resolve,reject});void dispatch();
  });
 }
 const markLost=(reason='connection_lost')=>{
  if(lost||closed)return;
  lost=true;clearWatchdog();rejectPending();
  // The integrated server closes the checkout after fencing HTTP. Do not
  // release from inside a pg error listener: pg-pool reattaches its idle
  // listener during release and may deliver an in-flight fatal error there.
  if(acquired&&!onAuthorityLost&&(reason==='probe_timeout'||reason==='backend_changed')){
   try{close();}catch(error){onError?.(error);}
  }
  if(acquired&&onAuthorityLost){
   Promise.resolve().then(()=>onAuthorityLost(Object.assign(new Error('authority_lost'),{reason})))
    .catch(error=>onError?.(error));
  }
 };
 function discard(client){
  // Destroy rather than returning an unknown session to the idle pool.
  // pg does not cancel an in-progress pool.connect() when our timer wins.
  try{client.release(true);}catch(error){onError?.(error);}
 }
 function scheduleProbe(){
  if(lost||closed)return;
  nextProbe=setTimeout(async()=>{
   // As with the old driver queue, waiting for the strand is part of the
   // probe window. A hung write cannot defer the local loss deadline.
   deadline=setTimeout(()=>markLost('probe_timeout'),authorityProbeTimeoutMs);
   deadline.unref();
   try{
    await enqueue(async()=>{
     try{
      // Use this exact checkout, never the generic pool. A healthy second
      // checkout says nothing about reachability of our dedicated holder.
      const {rows}=await holder.query('SELECT pg_backend_pid() AS pid');
      if(rows[0]?.pid!==pid)markLost('backend_changed');
     }catch{markLost('probe_failed');}
    });
   }catch{markLost('probe_failed');}
   finally{clearTimeout(deadline);scheduleProbe();}
  },authorityProbeIntervalMs);
  nextProbe.unref();
 }
 function fenced(sql,args){
  return enqueue(async()=>{
   try{
    const {rows}=await holder.query(sql,[epoch,...args]);
    if(lost||closed)throw authorityLost();
    return rows[0].result;
   }catch(error){
    if(LOST_DB_CODES.has(error.code)||error.message==='authority_lost')markLost();
    throw error;
   }
  });
 }
 function close(){
  if(closed)return;closed=true;lost=true;clearWatchdog();rejectPending();
  // Destroy rather than return to the idle pool: session advisory locks
  // must never follow another request, even on a failed claim.
  if(holder)discard(holder);
 }
 try{
  const checkout=Promise.resolve(pool.connect()).then(client=>{
   if(expired()){
    // A late checkout never sends a claim and never starts a watchdog.
    discard(client);throw startupError();
   }
   holder=client;
   // This is a permanently reserved session; it is never reacquired.
   holder.on('error',()=>markLost());
   holder.once('end',()=>markLost());
  });
  await Promise.race([checkout,startupDeadline]);
  if(expired())throw startupError();
  if(lost)throw Error('authority_lost');
  startupPhase='claim';
  const request=holder.query(
   'SELECT snake_lab.claim_match_authority_v1($1) AS result,pg_backend_pid() AS pid',[epoch]);
  const {rows:[claim]}=await Promise.race([request,startupDeadline]);
  // The promise and watchdog do not survive a local startup timeout even if
  // PostgreSQL completed the claim and committed an epoch on its own side.
  if(expired())throw startupError();
  if(lost||!Number.isSafeInteger(claim?.pid))throw Error('authority_lost');
  acquired=true;pid=claim.pid;
  clearTimeout(startupTimer);
  scheduleProbe();
  return {
   recovered:claim.result,
   available:()=>!lost&&!closed,
   async start(descriptor){
    const payload=canonicalStart({...descriptor,owner:epoch,policy:DAILY_REWARD_POLICY});
    const inserted=await fenced('SELECT snake_lab.begin_timed_match_v1($1,$2,$3) AS result',[descriptor.matchId,payload]);
    if(!inserted)throw RangeError('start_conflict');
   },
   abort:matchId=>fenced('SELECT snake_lab.abort_timed_start_v1($1,$2) AS result',[matchId]),
   finalize:match=>fenced('SELECT snake_lab.finalize_timed_match_v1($1,$2,$3) AS result',[match.matchId,canonicalFinal(match)]),
   close
  };
 }catch(error){
  close();throw error;
 }finally{clearTimeout(startupTimer);}
}
