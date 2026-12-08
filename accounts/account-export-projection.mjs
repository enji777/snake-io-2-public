import {CATALOG} from '../online/public/skins.js';
import {types} from 'node:util';

const PURPOSE='own-account-export-v1';
const MAX_GRANT_MS=5*60_000;
const MAX_ROWS=100;
const MAX_BYTES=32*1024;
const MAX_BALANCE=1_000_000_000;
const MAX_TIMESTAMP=253_402_300_799_999;
const unavailable=()=>{throw new Error('account_export_unavailable');};
const has=Object.hasOwn;
const whole=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const timestamp=v=>whole(v,0,MAX_TIMESTAMP);
const subject=v=>(typeof v==='string'&&/^[1-9][0-9]{0,15}$/.test(v)&&
 BigInt(v)<=BigInt(Number.MAX_SAFE_INTEGER));
const isOpaqueRef=v=>v!==null&&typeof v==='object';

function exact(obj,required,optional=[]){
 if(!obj||typeof obj!=='object'||types.isProxy(obj)||Array.isArray(obj))unavailable();
 const proto=Object.getPrototypeOf(obj);
 if(proto!==Object.prototype&&proto!==null)unavailable();
 const descriptors=Object.getOwnPropertyDescriptors(obj);
 for(const key of Reflect.ownKeys(descriptors)){
  if(typeof key!=='string'||(!required.includes(key)&&!optional.includes(key))||
    !has(descriptors[key],'value')||!descriptors[key].enumerable)unavailable();
 }
 if(required.some(key=>!has(descriptors,key)))unavailable();
 return descriptors;
}
function boundedList(value,limit,project){
 if(types.isProxy(value)||!Array.isArray(value)||value.length>limit)unavailable();
 const descriptors=Object.getOwnPropertyDescriptors(value);
 if(Reflect.ownKeys(descriptors).length!==value.length+1)unavailable();
 return Array.from({length:value.length},(_,i)=>{
  const d=descriptors[i];
  if(!d||!has(d,'value')||!d.enumerable)unavailable();
  return project(d.value);
 });
}
const catalogNames=new Map(CATALOG.map(({id,name})=>[id,name]));
const catalogItem=v=>typeof v==='string'&&catalogNames.has(v);
const iso=ms=>new Date(ms).toISOString();
const exportLimit=Object.freeze({
 scope:'profile_inventory_settled_matches',
 omitted:Object.freeze(['authentication','sessions','recovery','other_players','pending_matches','purchase_transactions'])
});

/**
 * Trusted in-process projection only. readGrant must be a server-side reader
 * of an authentic, current password reauth attestation bound to the exact
 * authenticated session reference. It must not mint/accept a grant from
 * request JSON, trust a client boolean, or return an unbound user's grant.
 * This module does not authenticate, issue, persist or consume a grant.
 */
export function makeAccountExportProjector({readGrant,now=Date.now}={}){
 if(typeof readGrant!=='function'||typeof now!=='function')unavailable();
 return function project(input){
  try{
   exact(input,['sessionRef','proof','snapshot']);
   const {sessionRef,proof,snapshot}=input;
   if(!isOpaqueRef(sessionRef)||!isOpaqueRef(proof))unavailable();
   const current=now();
   if(!timestamp(current))unavailable();
   const grant=readGrant({sessionRef,proof,purpose:PURPOSE});
   if(types.isPromise(grant)){
    Promise.prototype.then.call(grant,undefined,()=>{});
    unavailable();
   }
   exact(grant,['purpose','sessionRef','subject','reauthenticatedAt','expiresAt']);
   const {subject:owner,reauthenticatedAt,expiresAt}=grant;
   if(grant.purpose!==PURPOSE||grant.sessionRef!==sessionRef||!subject(owner)||
     !timestamp(reauthenticatedAt)||!timestamp(expiresAt)||
     reauthenticatedAt>current||current>=expiresAt||
     expiresAt<=reauthenticatedAt||expiresAt-reauthenticatedAt>MAX_GRANT_MS)unavailable();

   // Snapshot is an owner-scoped selection from a trusted store adapter,
   // never an HTTP body and never the raw /me, receipt, ledger or SQL row.
   exact(snapshot,['owner','asOf','profile','inventory','history']);
   if(snapshot.owner!==owner||!timestamp(snapshot.asOf)||
      snapshot.asOf<reauthenticatedAt||snapshot.asOf>current)unavailable();
   const p=snapshot.profile;
   exact(p,['owner','name','balance','equipped']);
   if(p.owner!==owner||typeof p.name!=='string'||!/^[A-Za-z0-9_]{3,24}$/.test(p.name)||
     !whole(p.balance,0,MAX_BALANCE)||(p.equipped!==null&&!catalogItem(p.equipped)))unavailable();

   const inventory=boundedList(snapshot.inventory,Object.keys(CATALOG).length,entry=>{
    exact(entry,['owner','item']);
    if(entry.owner!==owner||!catalogItem(entry.item))unavailable();
    return {item:entry.item,name:catalogNames.get(entry.item)};
   });
   const owned=new Set(inventory.map(v=>v.item));
   if(owned.size!==inventory.length||(p.equipped!==null&&!owned.has(p.equipped)))unavailable();

   const h=snapshot.history;
   exact(h,['coverage','rows'],['limit']);
   if(h.coverage==='complete'){
    if(has(h,'limit'))unavailable();
   }else if(h.coverage==='recent'){
    if(!whole(h.limit,1,MAX_ROWS))unavailable();
   }else unavailable();
   const history=boundedList(h.rows,h.coverage==='recent'?h.limit:MAX_ROWS,entry=>{
    exact(entry,['owner','time','arena','cause','players','rank','score','coins'],['reason']);
    if(entry.owner!==owner||!timestamp(entry.time)||entry.time>snapshot.asOf||
      !['night','ice'].includes(entry.arena)||!['time','eliminated'].includes(entry.cause)||
      !whole(entry.players,1,8)||!whole(entry.coins,0,500)||
      (entry.rank===null)!==(entry.score===null)||
      (entry.rank!==null&&(!whole(entry.rank,1,entry.players)||!whole(entry.score,0,2_147_483_647)))||
      (has(entry,'reason')&&!((entry.reason==='paid'&&entry.coins>0)||
          (entry.reason==='daily_cap'&&entry.coins===0))))unavailable();
    const out={finishedAt:iso(entry.time),arena:entry.arena,cause:entry.cause,
     players:entry.players,rank:entry.rank,score:entry.score,coins:entry.coins};
    if(has(entry,'reason'))out.rewardStatus=entry.reason;
    return out;
   });

   const out={schema:PURPOSE,version:1,asOf:iso(snapshot.asOf),scope:exportLimit.scope,
    omitted:[...exportLimit.omitted],
    profile:{name:p.name,balance:p.balance,equipped:p.equipped},
    inventory,
    settledMatchHistory:{coverage:h.coverage,...(h.coverage==='recent'?{limit:h.limit}:{}),rows:history}};
   if(Buffer.byteLength(JSON.stringify(out),'utf8')>MAX_BYTES)unavailable();
   const finishedAt=now();
   if(!timestamp(finishedAt)||finishedAt<current||finishedAt>=expiresAt)unavailable();
   return out;
  }catch{unavailable();}
 };
}
