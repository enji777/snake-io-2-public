import {randomBytes,randomUUID} from 'node:crypto';

const matchPattern=/^[A-Za-z0-9_-]{8,80}$/;
const actorPattern=/^[a-z][a-z0-9_]{0,62}$/;
const sessionPattern=/^[a-zA-Z0-9_-]{22,128}$/;
const tokenPattern=/^[a-f0-9]{64}$/;
export const retryScopes=Object.freeze({
 prepare:'reward.retry.prepare',confirm:'reward.retry.confirm',readback:'reward.retry.readback'
});
const state=name=>Object.freeze({state:name});
const same=(a,b)=>a?.actor===b?.actor&&a?.session===b?.session;
const accept=instant=>instant instanceof Date&&Number.isFinite(instant.getTime())?
 Object.freeze({state:'queued',acceptedAt:instant.toISOString()}):null;

// Unmounted boundary. The owning loopback application must authenticate the
// individual caller, determine a scoped reviewed receipt, and supply its own
// verified dedicated command repository. No inherited web role/config is used.
export function makeOwnedRetryIntent({publicOrigin,authorize,repository,now=()=>performance.now()}={}){
 let origin;
 try{origin=new URL(publicOrigin);}catch{throw Error('owned_retry_intent_config');}
 if(origin.origin!==publicOrigin||origin.protocol!=='https:'||origin.hostname!=='127.0.0.1'||!origin.port||
  typeof authorize!=='function'||typeof repository?.retry!=='function'||typeof repository?.readback!=='function')
  throw Error('owned_retry_intent_config');
 const issued=new Map(), lifetime=30_000, keep=300_000, cap=64, perSession=4;
 let logicalTime=0;
 const time=()=>logicalTime=Math.max(logicalTime,now());
 const collect=t=>{
  for(const [key,entry] of issued){
   if(t>=entry.forget&&entry.phase!=='running')issued.delete(key);
  }
 };
 const admit=async(request,scope,details)=>{
  if(request?.origin!==publicOrigin)return null;
  try{
   const value=await authorize(request.authority,scope,details);
   if(value?.scope!==scope||typeof value.actor!=='string'||!actorPattern.test(value.actor)||
    typeof value.session!=='string'||!sessionPattern.test(value.session))return null;
   return {actor:value.actor,session:value.session};
  }catch{return null;}
 };
 const locate=request=>{
  const token=request?.intent;
  if(typeof token!=='string'||!tokenPattern.test(token))return null;
  const entry=issued.get(token),t=time();
  return entry&&t<entry.forget&&request.matchId===entry.job.matchId&&request.generation===entry.job.generation?entry:null;
 };
 return Object.freeze({
  async prepare(request){
   if(typeof request?.matchId!=='string'||!matchPattern.test(request.matchId)||
    !Number.isSafeInteger(request.generation)||request.generation<1)return state('refused');
   const target=Object.freeze({matchId:request.matchId,generation:request.generation});
   const principal=await admit(request,retryScopes.prepare,target);
   if(!principal)return state('refused');
   const t=time();collect(t);
   const existing=[...issued.values()].filter(e=>same(e.principal,principal));
   const episode=existing.filter(e=>e.job.matchId===target.matchId&&e.job.generation===target.generation);
   if(episode.some(e=>e.result?.state==='queued'))return state('already_submitted');
   if(episode.some(e=>((e.phase==='prepared'&&t<e.confirmBy)||e.phase==='running'||e.phase==='unknown')))return state('already_pending');
   if(issued.size>=cap||existing.length>=perSession)return state('busy');
   const intent=randomBytes(32).toString('hex');
   issued.set(intent,{principal,job:Object.freeze({...target,operationId:randomUUID()}),
    confirmBy:t+lifetime,forget:t+keep,phase:'prepared',result:null});
   return Object.freeze({state:'prepared',intent,expiresInMs:lifetime});
  },
  async cancel(request){
   const initial=locate(request);
   if(!initial||initial.phase!=='prepared')return state('refused');
   const principal=await admit(request,retryScopes.prepare,initial.job);
   const entry=locate(request);
   if(!entry||entry!==initial||entry.phase!=='prepared'||!same(entry.principal,principal))return state('refused');
   issued.delete(request.intent);
   return state('cancelled');
  },
  async confirm(request){
   const initial=locate(request);
   if(!initial||request?.confirmed!==true)return state('refused');
   const principal=await admit(request,retryScopes.confirm,initial.job);
   const entry=locate(request);
   if(!entry||entry!==initial||!same(entry.principal,principal))return state('refused');
   if(entry.phase==='running')return state('processing');
   if(entry.phase==='unknown')return state('unknown');
   if(entry.phase==='done')return entry.result;
   if(time()>=entry.confirmBy)return state('expired');
   // Transition synchronously before invoking the repository. No implicit
   // repeated mutation, even when the network acknowledgement is lost.
   entry.phase='running';
   try{
    const reply=await repository.retry(entry.principal.actor,entry.job);
    if(reply===null||accept(reply)){
     entry.result=reply===null?state('refused'):accept(reply);entry.phase='done';
    }else entry.phase='unknown';
   }catch{entry.phase='unknown';}
   return entry.result??state('unknown');
  },
  async readback(request){
   const initial=locate(request);
   if(!initial)return state('refused');
   const principal=await admit(request,retryScopes.readback,initial.job);
   const entry=locate(request);
   if(!entry||entry!==initial||!same(entry.principal,principal))return state('refused');
   if(entry.phase==='prepared')return state('not_submitted');
   if(entry.phase==='running')return state('processing');
   if(entry.phase==='done')return entry.result;
   try{
    const durable=accept(await repository.readback(entry.principal.actor,entry.job));
    if(durable){entry.result=durable;entry.phase='done';return durable;}
   }catch{}
   // An empty/failed read is not proof no commit took place.
   return state('unknown');
  }
 });
}
