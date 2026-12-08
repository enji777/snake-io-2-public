import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {isIP} from 'node:net';
import {makeAccountExportAttachment} from './account-export-attachment.mjs';
import {makeAccountExportReauth} from './account-export-reauth.mjs';
import {sameVerifiedPassword,validLoginPassword,verifyPasswordRecord} from './password-kdf.mjs';
import {localRecoveryOrigin,recoveryRequestAllowed} from './recovery-http.mjs';

export const ACCOUNT_EXPORT_LOCAL_PATH='/api/account/export';
export const ACCOUNT_EXPORT_LOCAL_CSRF_PATH='/api/account/export-csrf';
const PURPOSE='own-account-export-v1';
const RECENT_LIMIT=20;
const WINDOW_MS=60_000, ACCOUNT_LIMIT=6, ACCOUNT_KEYS=128;
const MAX_TIME=253_402_300_799_999;
const proxyHeader=key=>key==='forwarded'||key==='via'||key==='x-real-ip'||key.startsWith('x-forwarded-');
const clockValue=n=>Number.isSafeInteger(n)&&n>=0&&n<=MAX_TIME;
const accountId=n=>Number.isSafeInteger(n)&&n>0;
const hexDigest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const ref=()=>Object.freeze(Object.create(null));

function localAddress(value){
 if(typeof value!=='string')return false;
 const ip=value.replace(/^::ffff:/i,'');
 return ip==='::1'||(isIP(ip)===4&&ip.startsWith('127.'));
}
export function accountExportLocalOrigin(enabled,origin,secureCookies=false){
 if(enabled!==true)return null;
 try{return localRecoveryOrigin(true,origin,secureCookies);}
 catch{throw new Error('account_export_loopback_origin_required');}
}

export function accountExportLocalRequestAllowed(req,configuredOrigin,post=false){
 return !!configuredOrigin&&!!req?.headers&&localAddress(req.socket?.localAddress)&&
  (req.socket.encrypted===true)===(configuredOrigin.protocol==='https:')&&
  recoveryRequestAllowed(req,configuredOrigin,post)&&!Object.keys(req.headers).some(proxyHeader);
}

function bindingMatches(prior,current){
 return !!current&&sameVerifiedPassword(prior,current)&&prior.auth_epoch===current.auth_epoch&&
  prior.expires_at===current.expires_at&&prior.session_digest===current.session_digest;
}
function makeSnapshot(owner,asOf,profile){
 const profileOwner=String(profile.id);
 if(profileOwner!==owner||!Array.isArray(profile.inventory)||!Array.isArray(profile.recentMatches)||
    profile.inventory.length>64||profile.recentMatches.length>RECENT_LIMIT)
  throw new Error('account_export_unavailable');
 const {name,balance,equipped}=profile;
 return {owner,asOf,profile:{owner,name,balance,equipped},
  inventory:profile.inventory.map(item=>({owner,item})),
  history:{coverage:'recent',limit:RECENT_LIMIT,rows:profile.recentMatches.map(
   ({time,arena,cause,players,rank,score,coins})=>({owner,time,arena,cause,players,rank,score,coins}))}};
}

/**
 * Optional development-only route. The caller must expose it only from an
 * explicitly local launcher, never a public socket, reverse proxy, or
 * temporary hosted-account environment. Default construction is inert.
 * All injected store functions are synchronous and trusted: loadCredential
 * resolves the live cookie on each call and checks expiry; profile reads by
 * the proven owner only. Password-format parsing and KDF capacity are reused
 * from the surrounding account service.
 */
export function makeAccountExportLocalHttp({enabled=false,origin,secureCookies=false,now=Date.now,
 readBody,fail,requireUser,loadCredential,profile,limitAuth,tryAcquireAuth}={}){
 if(enabled!==true)return async()=>false;
 const configured=accountExportLocalOrigin(true,origin,secureCookies);
 if([now,readBody,fail,requireUser,loadCredential,profile,limitAuth,tryAcquireAuth].some(x=>typeof x!=='function'))
  throw new Error('account_export_local_configuration_required');
 const limits=new Map(),proofKey=randomBytes(32);
 const proofFor=row=>createHmac('sha256',proofKey).update(
  [PURPOSE,row.session_digest,row.id,row.auth_epoch].join('\0')).digest('hex');
 const proofMatches=(provided,row)=>hexDigest(provided)&&
  timingSafeEqual(Buffer.from(provided,'hex'),Buffer.from(proofFor(row),'hex'));
 const live=(req,id)=>{
  const row=loadCredential(req);
  if(!row||row.id!==id||!Number.isSafeInteger(row.auth_epoch)||row.auth_epoch<0||
     !hexDigest(row.session_digest)||!clockValue(row.expires_at)||row.expires_at<=now())
   return null;
  return row;
 };

 function accountAdmission(id){
  const at=now();
  if(!clockValue(at))fail(429,'try_later');
  for(const [key,value] of limits)if(value.until<=at)limits.delete(key);
  let entry=limits.get(id);
  if(!entry){
   if(limits.size>=ACCOUNT_KEYS)fail(429,'try_later');
   entry={count:0,until:at+WINDOW_MS};limits.set(id,entry);
  }
  if(++entry.count>ACCOUNT_LIMIT)fail(429,'try_later');
 }

 return async function handleExport(req,res,path){
  const post=path===ACCOUNT_EXPORT_LOCAL_PATH&&req.method==='POST';
  const bootstrap=path===ACCOUNT_EXPORT_LOCAL_CSRF_PATH&&req.method==='GET';
  if((!post&&!bootstrap)||req.url!==path)return false;
  if(!accountExportLocalRequestAllowed(req,configured,post))fail(403,'origin_rejected');
  limitAuth(req);
  const {id}=requireUser(req);
  if(!accountId(id))fail(401,'login_required');
  const initial=live(req,id);
  if(!initial)fail(401,'login_required');
  if(bootstrap){
   res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
   res.end(JSON.stringify({accountId:id,csrfToken:proofFor(initial)}));
   return true;
  }
  const supplied=req.headers['x-snake-export-csrf'];
  if(!proofMatches(supplied,initial))fail(403,'csrf_rejected');
  accountAdmission(id);
  const body=await readBody(req,['currentPassword']);
  if(!validLoginPassword(body.currentPassword))fail(400,'invalid_request');
  // Ask the store to authenticate the exact same cookie after body parsing and
  // again after the asynchronous password derivation, never infer from the ID.
  const prior=live(req,id);
  if(!bindingMatches(initial,prior)||!proofMatches(supplied,prior))fail(401,'login_required');
  const release=tryAcquireAuth();
  if(!release)fail(429,'try_later');
  let verified;
  try{verified=await verifyPasswordRecord(body.currentPassword,prior);}
  finally{release();}
  const stable=()=>bindingMatches(prior,live(req,id))&&proofMatches(supplied,prior);
  if(!verified||!stable())fail(401,'reauthentication_required');

  const reauthenticatedAt=now(),owner=String(id),sessionRef=ref(),verdictRef=ref();
  const reauth=makeAccountExportReauth({now,capacity:1,ttlMs:15_000,
   inspectKdfVerdict:input=>input.purpose===PURPOSE&&input.sessionRef===sessionRef&&input.verdictRef===verdictRef
    ?{purpose:PURPOSE,sessionRef,subject:owner,reauthenticatedAt}:null,
   currentSession:input=>input.purpose===PURPOSE&&input.sessionRef===sessionRef&&stable()?{sessionRef,subject:owner}:null,
  });
  const proof=reauth.issue({sessionRef,verdictRef});
  if(!proof)fail(401,'reauthentication_required');
  const snapshot=makeSnapshot(owner,now(),profile(id));
  const attachment=makeAccountExportAttachment({now,readGrant:reauth.readGrant})({sessionRef,proof,snapshot});
  res.writeHead(200,attachment.headers);
  res.end(attachment.body);
  return true;
 };
}
