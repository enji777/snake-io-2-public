import {types} from 'node:util';

const PURPOSE='own-account-export-v1';
const MAX_TTL_MS=300_000;
const MAX_PENDING=256;
const MAX_TIME=253_402_300_799_999;
const MAX_SUBJECT=BigInt(Number.MAX_SAFE_INTEGER);
const has=Object.hasOwn;
const whole=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const isRef=v=>v!==null&&typeof v==='object'&&!types.isProxy(v)&&!Array.isArray(v);
const subject=v=>typeof v==='string'&&/^[1-9][0-9]{0,15}$/.test(v)&&BigInt(v)<=MAX_SUBJECT;

function plain(v,keys){
 if(types.isPromise(v)){
  // A mistakenly asynchronous adapter is not proof; handle a rejected promise
  // without returning it, logging it, or changing the synchronous contract.
  Promise.prototype.then.call(v,undefined,()=>{});
  return null;
 }
 if(!isRef(v))return null;
 const proto=Object.getPrototypeOf(v);
 if(proto!==Object.prototype&&proto!==null)return null;
 const fields=Object.getOwnPropertyDescriptors(v);
 const names=Reflect.ownKeys(fields);
 if(names.length!==keys.length||keys.some(k=>!has(fields,k)||!fields[k].enumerable||!has(fields[k],'value')))
  return null;
 return Object.fromEntries(keys.map(k=>[k,fields[k].value]));
}

/**
 * In-process boundary for the existing export projector, never HTTP.
 * Trusted inspectKdfVerdict resolves one stable opaque post-KDF verdict from
 * a real adapter (not an assertion from an input body). Trusted currentSession
 * independently resolves the exact live, non-revoked session and owner.
 * This module does not perform KDF, authenticate a session, access a store,
 * enforce an HTTP rate limit, or bind authority beyond these two callbacks.
 */
export function makeAccountExportReauth({inspectKdfVerdict,currentSession,now=Date.now,
 ttlMs=60_000,capacity=64}={}){
 if(typeof inspectKdfVerdict!=='function'||typeof currentSession!=='function'||typeof now!=='function'||
    !whole(ttlMs,1,MAX_TTL_MS)||!whole(capacity,1,MAX_PENDING))
  throw new Error('account_export_reauth_unavailable');
 const pending=new Map(),usedVerdicts=new WeakSet();
 let lastClock=-1,busy=false;
 const readClock=()=>{
  const t=now();
  if(!whole(t,0,MAX_TIME)||t<lastClock)return null;
  lastClock=t;
  return t;
 };
 const clearExpired=t=>{
  for(const [handle,record] of pending)
   if(t>=record.expiresAt)pending.delete(handle);
 };
 const invoke=operation=>{
  if(busy)return null;
  busy=true;
  try{return operation();}
  catch{return null;}
  finally{busy=false;}
 };
 const ownerOf=sessionRef=>{
  const binding=plain(currentSession(Object.freeze({sessionRef,purpose:PURPOSE})),['sessionRef','subject']);
  return binding?.sessionRef===sessionRef&&subject(binding.subject)?binding.subject:null;
 };
 const issue=input=>invoke(()=>{
  const request=plain(input,['sessionRef','verdictRef']);
  if(!request||!isRef(request.sessionRef)||!isRef(request.verdictRef)||
     request.sessionRef===request.verdictRef||usedVerdicts.has(request.verdictRef))return null;
  const {sessionRef,verdictRef}=request;
  const started=readClock();
  if(started===null)return null;
  clearExpired(started);
  if(pending.size>=capacity)return null;
  const verdict=plain(inspectKdfVerdict(Object.freeze({verdictRef,sessionRef,purpose:PURPOSE})),
   ['purpose','sessionRef','subject','reauthenticatedAt']);
  if(!verdict||verdict.purpose!==PURPOSE||verdict.sessionRef!==sessionRef||!subject(verdict.subject)||
     !whole(verdict.reauthenticatedAt,0,MAX_TIME-ttlMs))return null;
  const liveOwner=ownerOf(sessionRef);
  const completed=readClock(),expiresAt=verdict.reauthenticatedAt+ttlMs;
  if(completed===null||liveOwner!==verdict.subject||verdict.reauthenticatedAt>started||completed>=expiresAt)
   return null;
  clearExpired(completed);
  const handle=Object.freeze(Object.create(null));
  pending.set(handle,{sessionRef,subject:liveOwner,reauthenticatedAt:verdict.reauthenticatedAt,expiresAt});
  usedVerdicts.add(verdictRef);
  return handle;
 });
 // Give this function directly to makeAccountExportProjector as readGrant.
 // A matching handle burns before live authentication is checked. A handle
 // presented with another session cannot read or consume its owner's grant.
 const readGrant=input=>invoke(()=>{
  const request=plain(input,['sessionRef','proof','purpose']);
  if(!request||request.purpose!==PURPOSE||!isRef(request.sessionRef)||!isRef(request.proof))return null;
  const started=readClock();
  if(started===null)return null;
  clearExpired(started);
  const record=pending.get(request.proof);
  if(!record||record.sessionRef!==request.sessionRef)return null;
  pending.delete(request.proof);
  const liveOwner=ownerOf(record.sessionRef);
  const completed=readClock();
  if(completed===null||completed>=record.expiresAt||liveOwner!==record.subject)return null;
  clearExpired(completed);
  return Object.freeze({purpose:PURPOSE,...record});
 });
 // No timers. Cleanup is opportunistic as above, or on an explicit server
 // lifecycle sweep. The registry cannot accumulate more than capacity entries.
 const sweep=()=>invoke(()=>{
  const t=readClock();
  if(t===null)return null;
  clearExpired(t);
  return true;
 });
 return Object.freeze({issue,readGrant,sweep});
}
