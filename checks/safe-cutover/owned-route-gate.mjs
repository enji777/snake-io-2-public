// Local controlled rehearsal only. This module holds a route in memory,
// never starts a process itself, makes network calls, or touches a provider.
const snapshot=(phase,owner)=>Object.freeze({
 phase,origin:owner?.origin??null,instance:owner?.instance??null
});
const result=detail=>Object.freeze(detail);
const counts=['active','preparing','settling','unconfirmedStarts'];
const terminal=x=>x!==null&&typeof x==='object'&&Object.hasOwn(x,'status')&&x.status==='drained'&&
 counts.every(key=>Object.hasOwn(x,key)&&x[key]===0);
function endpoint({instance,origin}={}){
 if(typeof instance!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(instance)||typeof origin!=='string')return null;
 const port=/^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(origin)?.[1];
 return port&&Number(port)<=65535?Object.freeze({instance,origin}):null;
}

export function createOwnedRouteSequencer({source,startTarget,timeoutMs=12000}={}){
 const owner=endpoint(source??{});
 const beginDrain=source?.beginDrain,close=source?.close;
 if(!owner||typeof beginDrain!=='function'||typeof close!=='function'||typeof startTarget!=='function')
  throw new TypeError('invalid_local_cutover_fixture');
 if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>90000)
  throw new RangeError('invalid_local_cutover_timeout');

 let state=snapshot('serving',owner),task;
 const route=()=>state;
 const block=(reason,routeOwner=null)=>{
  state=snapshot('blocked',routeOwner);
  return result({status:'blocked',reason});
 };
 async function run(){
  const controller=new AbortController(),expired=Promise.withResolvers(),timeout=Symbol('timeout');
  const context=Object.freeze({signal:controller.signal});
  const deadline=performance.now()+timeoutMs;
  const timer=setTimeout(()=>{controller.abort();expired.resolve(timeout);},timeoutMs);
  let stage='drain';
  function withinBudget(){
   if(controller.signal.aborted||performance.now()>=deadline){controller.abort();throw timeout;}
  }
  async function step(work){
   withinBudget();
   const pending=Promise.resolve().then(()=>{withinBudget();return work(context);});
   const value=await Promise.race([pending,expired.promise]);
   if(value===timeout)throw timeout;
   withinBudget();
   return value;
  }
  try{
   state=snapshot('draining',owner);
   if(!terminal(await step(beginDrain)))return block('drain_unconfirmed',owner);
   // Retire old ingress before requesting a stop. On any irrecoverable/unknown
   // post-drain result stay parked; never infer backout or retry permissions.
   stage='close';state=snapshot('parked',null);
   if(await step(close)!==true)return block('source_close_unconfirmed');
   stage='target_start';
   const candidate=await step(startTarget);
   const next=endpoint(candidate??{}),ready=candidate?.ready;
   if(!next||next.origin===owner.origin||next.instance===owner.instance||typeof ready!=='function')
    return block('target_identity_invalid');
   stage='target_ready';
   if(await step(ready)!==true)return block('target_not_ready');
   withinBudget();
   state=snapshot('switched',next);
   return result({status:'switched',from:owner.instance,to:next.instance});
  }catch(error){
   return block(error===timeout?'deadline':stage+'_error',stage==='drain'?owner:null);
  }finally{clearTimeout(timer);}
 }
 // Promise is installed before any adapter executes (including reentrancy).
 return Object.freeze({route,switch:()=>task??=Promise.resolve().then(run)});
}
