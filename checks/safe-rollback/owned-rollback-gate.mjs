// Validation-only local rollback route. No process spawning, network calls,
// file changes, or hosting client. Adapters must prove facts on owned fixtures.
const digestPattern=/^[a-f0-9]{64}$/;
function owner(value){
 const {instance,origin}=value??{};
 const match=typeof origin==='string'&&/^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(origin);
 if(!match||Number(match[1])>65535||typeof instance!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(instance))
  return null;
 return Object.freeze({instance,origin});
}
const routeFor=(phase,process)=>Object.freeze({
 phase,origin:process?.origin??null,instance:process?.instance??null
});
const isParked=route=>route?.phase==='blocked'&&route.origin===null&&route.instance===null;
const claimed=new WeakSet();
export function createOwnedRollbackSequencer({
 failedRoute,failedAttempt,retired,rejected,baselineDigest,verifyBaseline,startBaseline,timeoutMs=12000
}={}){
 const a=owner(retired),b=owner(rejected),close=rejected?.close;
 const explicitRefusal=failedAttempt?.status==='blocked'&&failedAttempt.reason==='target_not_ready';
 if(!a||!b||a.instance===b.instance||a.origin===b.origin||typeof failedRoute!=='function'||
   typeof close!=='function'||typeof baselineDigest!=='string'||!digestPattern.test(baselineDigest)||
   typeof verifyBaseline!=='function'||typeof startBaseline!=='function')
  throw new TypeError('invalid_local_rollback_fixture');
 if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>90000)
  throw new RangeError('invalid_local_rollback_timeout');
 let state=routeFor('parked',null),task;
 const block=reason=>{state=routeFor('blocked',null);return Object.freeze({status:'blocked',reason});};
 async function run(){
  const controller=new AbortController(),expired=Promise.withResolvers(),limit=Symbol('timeout'),drift=Symbol('route-drift');
  const end=performance.now()+timeoutMs,context=Object.freeze({signal:controller.signal});
  const timer=setTimeout(()=>{controller.abort();expired.resolve(limit);},timeoutMs);
  let stage='route',original;
  function check(){
   if(controller.signal.aborted||performance.now()>=end){controller.abort();throw limit;}
  }
  function samePark(){
   if(failedRoute()!==original)throw drift;
  }
  async function step(callback){
   check();samePark();
   const pending=Promise.resolve().then(()=>{check();samePark();return callback(context);});
   const value=await Promise.race([pending,expired.promise]);
   if(value===limit)throw limit;
   check();return value;
  }
  try{
   // A previous active or still-pending route cannot become a rollback by
   // creating this helper. The old gate itself is never rewritten.
   if(!explicitRefusal)return block('unqualified_failure');
   original=failedRoute();
   if(!isParked(original)||!Object.isFrozen(original))return block('route_not_parked');
   if(claimed.has(original))return block('rollback_already_claimed');
   claimed.add(original);
   stage='rejected_close';
   if(await step(close)!==true)return block('rejected_close_unconfirmed');
   stage='baseline_verify';
   if(await step(verifyBaseline)!==baselineDigest)return block('baseline_mismatch');
   samePark();
   stage='baseline_start';
   const candidate=await step(startBaseline);
   const target=owner(candidate);
   if(!target||[a.instance,b.instance].includes(target.instance)||[a.origin,b.origin].includes(target.origin)||
      candidate.runtimeDigest!==baselineDigest||typeof candidate.ready!=='function')
     return block('baseline_identity_invalid');
   stage='baseline_readiness';
   if(await step(candidate.ready)!==true)return block('baseline_not_ready');
   samePark();
   check();state=routeFor('restored',target);
   return Object.freeze({status:'restored',to:target.instance});
  }catch(error){return block(error===limit?'deadline':error===drift?'route_not_parked':stage+'_error');}
  finally{clearTimeout(timer);}
 }
 return Object.freeze({route:()=>state,restore:()=>task??=Promise.resolve().then(run)});
}
