export const SNAPSHOT_TIMEOUT_MS=6000;
export const RECOVERY_WINDOW_MS=65000;

// Some browsers have AbortController but no static AbortSignal.timeout.
// Never turn those short requests into unbounded requests.
export function requestTimeoutSignal(ms,{native=globalThis.AbortSignal,later=setTimeout}={}){
  if(typeof native?.timeout==='function')return native.timeout(ms);
  const controller=new AbortController();
  later(()=>controller.abort(),ms);
  return controller.signal;
}

export function retryWait(failures,elapsed,windowMs=RECOVERY_WINDOW_MS){
  const remaining=windowMs-Math.max(0,elapsed);
  if(remaining<=0)return null;
  return Math.min(remaining,3000,350*2**Math.min(4,Math.max(0,failures-1)));
}

export function watchSnapshots(onTimeout,{timeoutMs=SNAPSHOT_TIMEOUT_MS,now=()=>performance.now(),later=setTimeout,cancel=clearTimeout}={}){
  let last=now(),stopped=false,timer;
  const check=()=>{
    if(stopped)return;
    const remaining=timeoutMs-(now()-last);
    if(remaining>0){timer=later(check,Math.ceil(remaining));return;}
    stopped=true;onTimeout();
  };
  timer=later(check,timeoutMs);
  return {seen(){last=now();},stop(){stopped=true;cancel(timer);}};
}

// A proxy error with an HTML page, or a truncated JSON response, is not
// evidence that the game server deleted this session.
export function streamEndReason(status,error){
  if(status===401&&error==='staging_access_required')return 'access';
  if(status===401&&error==='session_unavailable')return 'session';
  if(status===404&&error==='room_not_found')return 'room';
  return null;
}

// Input-to-own-ACK elapsed time includes server scheduling and snapshot
// delivery. This is a conservative response indicator, not RTT or loss.
export function makeLinkQuality(){
  const warnMs=300,recoverMs=245,spacingMs=250,windowMs=4000,expiryMs=5000;
  let warning=false,lastSample=-Infinity,clock=-Infinity;
  const confirmations=[];
  function advance(now){
    if(!Number.isFinite(now)||now<0||now<clock)return false;
    clock=now;
    if(now-lastSample>=expiryMs){
      warning=false;
      confirmations.length=0;
    }
    return true;
  }
  return {
    observe(ms,now){
      if(!Number.isFinite(ms)||ms<0||!advance(now)||now<=lastSample)return warning;
      lastSample=now;
      // Strongly contrary evidence ends the pending transition immediately.
      // Neutral jitter occupies a spaced slot, but cannot toggle the warning.
      if(warning?ms>=warnMs:ms<=recoverMs){
        confirmations.length=0;
        return warning;
      }
      while(confirmations.length&&now-confirmations[0].at>windowMs)confirmations.shift();
      if(confirmations.length&&now-confirmations[confirmations.length-1].at<spacingMs)return warning;
      const qualifies=warning?ms<=recoverMs:ms>=warnMs;
      confirmations.push({at:now,qualifies});
      if(confirmations.length>5)confirmations.shift();
      if(qualifies&&confirmations.filter(sample=>sample.qualifies).length>=3){
        warning=!warning;
        confirmations.length=0;
      }
      return warning;
    },
    high(now){
      advance(now);
      return warning;
    },
    reset(){
      warning=false;
      lastSample=clock=-Infinity;
      confirmations.length=0;
      return false;
    },
  };
}

// Advisory only: if snapshots advance slower than the playable 25 Hz clock,
// their relative backlog can grow even while receipts keep the stream alive.
// The first/best playable sample is a baseline, so this is not absolute age
// or network RTT. The caller resets it on reconnect, absence and new rounds.
export function makeSnapshotLag(){
  const tickMs=40, warnAboveMs=480, clearBelowMs=200, holdMs=520;
  let best=null,lastTick=null,lastNow=null,high=false,pending=null;
  function reset(){
    best=lastTick=lastNow=pending=null;
    high=false;
    return false;
  }
  return {
    observe(tick,now){
      if(!Number.isSafeInteger(tick)||tick<0||!Number.isFinite(now)||now<0||
        (lastNow!==null&&now<lastNow))return high;
      if(lastTick!==null&&tick<lastTick)reset();
      if(tick===lastTick)return high;
      const offset=now-tick*tickMs;
      // Track ordinary long-session timer drift slowly, but never let a
      // confirmed queue erase itself just by continuing to deliver late.
      const allowance=lastNow===null||high?0:Math.min(40,(now-lastNow)*.025);
      best=best===null?offset:Math.min(best+allowance,offset);
      lastTick=tick;lastNow=now;
      const grew=offset-best;
      const changes=high?grew<=clearBelowMs:grew>=warnAboveMs;
      if(!changes)pending=null;
      else if(pending===null)pending=now;
      else if(now-pending>=holdMs){high=!high;pending=null;}
      return high;
    },
    reset,
  };
}

// Observe sustained sparsity in *accepted* update arrivals. This is not a
// packet-loss estimate: pacing, the receiver or the server can all cause it.
export function makeSnapshotCadence(){
 const slow=[];
 let lastTick=null,lastAt=null,healthySince=null,healthyCount=0,warning=false;
 function reset(){
  lastTick=lastAt=healthySince=null;
  healthyCount=slow.length=0;warning=false;
 }
 return {
  observe(tick,now){
   if(!Number.isSafeInteger(tick)||tick<0||!Number.isFinite(now)||now<0||
      (lastAt!==null&&now<lastAt))return warning;
   if(lastTick!==null&&tick<lastTick)reset();
   if(tick===lastTick)return warning;
   const gap=lastAt===null?null:now-lastAt;
   lastAt=now;lastTick=tick;
   if(gap===null)return warning;
   while(slow.length&&now-slow[0]>1800)slow.shift();
   if(gap>=120&&gap<=1000){
    slow.push(now);
    if(slow.length>=3)warning=true;
   }
   if(gap>=18&&gap<=85){
    healthySince??=now;healthyCount++;
    if(healthyCount>=10&&now-healthySince>=650){
     warning=false;slow.length=0;
    }
   }else if(gap>=18){
    // Coalesced callbacks under 18 ms do not count as stable recovery.
    healthySince=null;healthyCount=0;
   }
   return warning;
  },
  reset
 };
}
