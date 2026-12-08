import {readOwnedStageAccountOptions} from '../staging/persistent-lab.mjs';
import {CATALOG} from '../online/public/skins.js';
import {purchaseExpectations} from './purchase-guard.mjs';
import {checkLogoutAllCsrf,checkLogoutAllOrigin,logoutAllCsrf,logoutAllOrigin} from './session-revocation.mjs';
import {exactRecoveryBody,localRecoveryOrigin,makeRecoveryHttp} from './recovery-http.mjs';
import {makeRecoveryService} from './recovery-service.mjs';
import {makeOwnedPgExportHttp} from './owned-pg-export-http.mjs';
import {makeMatchHistoryPager} from './match-history-cursor.mjs';
export {CATALOG};
import {createHash,randomBytes} from 'node:crypto';
import {makePasswordRecord,validLoginPassword,validRegistrationPassword,verifyPasswordRecord} from './password-kdf.mjs';
const DAY=86400000;
export const purchaseKey=/^[A-Za-z0-9_-]{8,80}$/;
const digest=value=>createHash('sha256').update(value).digest('hex');
class HttpError extends Error{constructor(status,code){super(code);this.status=status;}}
export const fail=(status,code)=>{throw new HttpError(status,code);};
function reply(res,status,data,headers={}){
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers});
 res.end(JSON.stringify(data));
}
async function readJson(req,exactStringKeys){
 if(String(req.headers['content-type']||'').split(';',1)[0].trim().toLowerCase()!=='application/json')fail(415,'json_required');
 let length=0;const parts=[];
 for await(const chunk of req){length+=chunk.length;if(length<=4096)parts.push(chunk);}
 if(length>4096)fail(413,'body_too_large');
 const bytes=Buffer.concat(parts);
 if(exactStringKeys)return exactRecoveryBody(bytes,exactStringKeys,fail);
 let value;try{value=JSON.parse(bytes.toString('utf8'));}catch{fail(400,'invalid_json');}
 if(!value||typeof value!=='object'||Array.isArray(value))fail(400,'object_required');
 return value;
}
export function makeAccountHttp(store,{secureCookies=false,publicOrigin,sessionRevocationEnabled=false,
 ownedLocalRecoveryAuth,stagingAccountCapability,now=Date.now,onError=()=>{}}={}){
 if(ownedLocalRecoveryAuth!==undefined){
  let origin;
  try{origin=new URL(publicOrigin);}catch{}
  if(typeof ownedLocalRecoveryAuth!=='function'||secureCookies!==false||origin?.origin!==publicOrigin||
     origin?.protocol!=='http:'||origin?.hostname!=='127.0.0.1'||!origin?.port)
   throw new Error('owned_local_recovery_adapter_required');
 }
 const ownedStage=readOwnedStageAccountOptions(stagingAccountCapability);
 const revocationOrigin=logoutAllOrigin(sessionRevocationEnabled||ownedStage?.sessionRevocation===true,publicOrigin,secureCookies);
 const revocationAllowed=(req,path)=>revocationOrigin&&(sessionRevocationEnabled||req.url===path&&ownedStage?.allow(req)===true);
 const limits=new Map();let authRunning=0;
 const historyPager=typeof store.history==='function'?makeMatchHistoryPager():null;
 const tokenFrom=req=>{
  const token=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('snake_session='))?.slice(14);
  return /^[a-f0-9]{64}$/.test(token??'')?token:null;
 };
 const tokenHash=req=>{const token=tokenFrom(req);return token?digest(token):null;};
 const signedIn=async req=>{const hash=tokenHash(req);return hash?store.lookupSession(hash,now()):null;};
 const requireUser=async req=>{const found=await signedIn(req);if(!found)fail(401,'login_required');return found;};
 function limit(req){
  const at=now(),key=req.socket.remoteAddress||'local';
  for(const [k,v] of limits)if(v.reset<=at)limits.delete(k);
  let v=limits.get(key);
  if(!v){if(limits.size>=4096)fail(429,'try_later');v={count:0,reset:at+60000};limits.set(key,v);}
  if(++v.count>16||authRunning>=5)fail(429,'try_later');
 }
 function tryAcquire(){
  if(authRunning>=5)return null;
  authRunning++;
  let active=true;
  return ()=>{if(active){active=false;authRunning--;}};
 }
 // An explicitly configured local composition can use this exact adapter's
 // private gate. The normal returned HTTP API never publishes these hooks.
 if(ownedLocalRecoveryAuth!==undefined)ownedLocalRecoveryAuth(Object.freeze({
  tokenFrom,sessionDigest:digest,sessionUser:signedIn,requireUser,limitIssue:limit,tryAcquire,readBody:readJson,fail,reply,
 }));
 const ownedRecovery=ownedStage?.recovery?makeRecoveryHttp({
  service:makeRecoveryService(ownedStage.recovery,{tryAcquire}),
  configured:localRecoveryOrigin(true,publicOrigin,secureCookies),secureCookies,now,fail,reply,readBody:readJson,
  requireUser,sessionUser:signedIn,tokenFrom,sessionDigest:digest,limitIssue:limit,
 }):null;
 const ownedExport=ownedStage?.exportStore?makeOwnedPgExportHttp({
  store:ownedStage.exportStore,origin:publicOrigin,allow:ownedStage.allow,now,fail,reply,readBody:readJson,
  requireUser,tokenHash,limit,tryAcquire,
 }):null;
 const cookie=token=>'snake_session='+(token||'')+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+(token?7*DAY/1000:0)+(secureCookies?'; Secure':'');
 async function auth(req,res,isNew){
  limit(req);
  const {username:name,password}=await readJson(req);
  if(typeof name!=='string'||!/^[a-zA-Z0-9_]{3,24}$/.test(name)||
      !(isNew?validRegistrationPassword(password):validLoginPassword(password)))fail(400,'invalid_credentials_format');
  const release=tryAcquire();
  if(!release)fail(429,'try_later');
  try{
   const key=name.toLowerCase(),prior=isNew?null:await store.lookupName(key);
   const credential=isNew?await makePasswordRecord(password):null;
   if(!isNew&&!await verifyPasswordRecord(password,prior))fail(401,'invalid_credentials');
   const token=randomBytes(32).toString('hex'),at=now();
   const session={old:tokenHash(req),hash:digest(token),at,expires:at+7*DAY};
   let id;
   if(isNew)id=await store.register({name,key,...credential,session});
   else{
    id=prior.id;
    await store.rotateSession(key,prior,session);
   }
   reply(res,isNew?201:200,await store.profile(id),{'Set-Cookie':cookie(token)});
  }finally{release();}
 }
 async function handle(req,res){
  const path=(req.url||'').split('?',1)[0];
  if(!path.startsWith('/api/account/'))return false;
  try{
   const method=req.method;
   if(method==='POST'){
    const expected=publicOrigin||((secureCookies?'https':'http')+'://'+req.headers.host),origin=req.headers.origin;
    if((origin&&origin!==expected)||req.headers['sec-fetch-site']==='cross-site')fail(403,'origin_rejected');
   }
   if(ownedRecovery&&req.url===path&&path.startsWith('/api/account/recovery/')&&ownedStage.allow(req)&&
      await ownedRecovery(req,res,path))return true;
   if(ownedExport&&await ownedExport(req,res,path))return true;
   if(method==='POST'&&path==='/api/account/register')await auth(req,res,true);
   else if(method==='POST'&&path==='/api/account/login')await auth(req,res,false);
   else if(method==='POST'&&path==='/api/account/logout'){
    await readJson(req);const hash=tokenHash(req);if(hash)await store.dropSession(hash);
    reply(res,200,{ok:true},{'Set-Cookie':cookie(null)});
   }else if(revocationAllowed(req,path)&&method==='GET'&&path==='/api/account/session-csrf'){
    checkLogoutAllOrigin(req,revocationOrigin,false,fail);
    await requireUser(req);
    reply(res,200,{csrfToken:logoutAllCsrf(tokenFrom(req))});
   }else if(revocationAllowed(req,path)&&method==='POST'&&path==='/api/account/logout-all'){
    checkLogoutAllOrigin(req,revocationOrigin,true,fail);
    const {id}=await requireUser(req);
    checkLogoutAllCsrf(req,tokenFrom(req),fail);
    if(Object.keys(await readJson(req)).length)fail(400,'invalid_request');
    await store.revokeSessions(id,tokenHash(req),now);
    reply(res,200,{ok:true},{'Set-Cookie':cookie(null)});
   }else if(method==='GET'&&path==='/api/account/me')reply(res,200,await store.profile((await requireUser(req)).id));
   else if(method==='GET'&&path==='/api/account/history'&&historyPager){
    const {id}=await requireUser(req);
    let request;
    try{request=historyPager.read(req.url,id);}
    catch(error){if(error?.message==='invalid_history_cursor')fail(400,'invalid_history_cursor');throw error;}
    const {arena,before}=request;
    const rows=await store.history(id,before,arena);
    if((await requireUser(req)).id!==id)fail(401,'login_required');
    reply(res,200,historyPager.page(id,rows,arena),{'X-Snake-Account-Id':String(id)});
   }else if(method==='GET'&&path==='/api/account/catalog')reply(res,200,{items:CATALOG});
   else if(method==='POST'&&path==='/api/account/buy'){
    await requireUser(req);const data=await readJson(req),{id}=await requireUser(req),item=CATALOG.find(x=>x.id===data.itemId);
    if(!item||typeof data.requestId!=='string'||!purchaseKey.test(data.requestId))fail(400,'invalid_purchase');
    const expectedPrice=purchaseExpectations(data,id,fail);
    reply(res,200,await store.buy(id,item,data.requestId,now(),expectedPrice));
   }else if(method==='POST'&&path==='/api/account/equip'){
    await requireUser(req);const data=await readJson(req),{id}=await requireUser(req);
    if(data.itemId!==null&&typeof data.itemId!=='string')fail(409,'not_owned');
    reply(res,200,await store.equip(id,data.itemId));
   }else fail(404,'route_not_found');
  }catch(error){
   if(error instanceof HttpError)reply(res,error.status,{error:error.message});
   else if(ownedRecovery&&path.startsWith('/api/account/recovery/'))reply(res,503,{error:'recovery_unavailable'});
   else if(ownedExport&&(path==='/api/account/export'||path==='/api/account/export-csrf'))reply(res,503,{error:'account_export_unavailable'});
   else{
    const isAuth=path==='/api/account/register'||path==='/api/account/login'||
          path==='/api/account/logout-all'||path==='/api/account/session-csrf';
    onError(isAuth?new Error('account_auth_failed'):error);
    reply(res,500,{error:'internal_error'});
   }
  }
  return true;
 }
 async function roomIdentity(req){
  const hash=tokenHash(req);if(!hash)return null;
  const joined=await store.lookupIdentity(hash,now());if(!joined)return null;
  return {skin:joined.skin,rewardSeat:async()=>(await store.lookupSession(hash,now()))?.id===joined.id?joined.id:null};
 }
 async function matchSeat(req){return (await roomIdentity(req))?.rewardSeat??null;}
 return {handle,sessionUser:signedIn,matchSeat,roomIdentity,...store.matchMethods};
}
