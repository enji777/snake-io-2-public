import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {isIP} from 'node:net';

const PREFIX='/api/account/recovery/';
const COOKIE='snake_recovery_csrf';
const TTL=5*60_000;
const HEX64=value=>typeof value==='string'&&value.length===64&&!/[^0-9a-f]/.test(value);
const unmap=address=>address.replace(/^::ffff:/i,'');
const loopback=address=>{
 if(typeof address!=='string')return false;
 const ip=unmap(address);
 return ip==='::1'||(isIP(ip)===4&&ip.startsWith('127.'));
};

export function localRecoveryOrigin(enabled,origin,secureCookies){
 if(!enabled)return null;
 let url;try{url=new URL(origin);}catch{throw Error('recovery_loopback_origin_required');}
 if(url.origin!==origin||!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||
    !((url.protocol==='http:'&&!secureCookies)||(url.protocol==='https:'&&secureCookies)))
  throw Error('recovery_loopback_origin_required');
 return url;
}

export function recoveryRequestAllowed(req,configured,post=false){
 const {origin,host,'sec-fetch-site':site}=req.headers;
 return !!configured&&loopback(req.socket.remoteAddress)&&host===configured.host&&site!=='cross-site'&&site!=='same-site'&&
  (post?origin===configured.origin:origin===undefined||origin===configured.origin);
}

export function exactRecoveryBody(bytes,keys,fail){
 let text;try{text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);}catch{fail(400,'invalid_request');}
 // Parse only a flat JSON object of strings, retaining duplicate-key detection
 // (ordinary JSON.parse would silently discard the first value).
 const string=/"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y;
 const answer=Object.create(null),allowed=new Set(keys);
 let cursor=0;
 const ws=()=>{while(cursor<text.length&&/[ \t\r\n]/.test(text[cursor]))cursor++;};
 const character=value=>{ws();if(text[cursor++]!==value)fail(400,'invalid_request');};
 const field=()=>{ws();string.lastIndex=cursor;const found=string.exec(text);if(!found)fail(400,'invalid_request');cursor=string.lastIndex;return JSON.parse(found[0]);};
 character('{');
 for(let i=0;i<keys.length;i++){
  if(i)character(',');
  const key=field();
  if(!allowed.has(key)||Object.hasOwn(answer,key))fail(400,'invalid_request');
  character(':');answer[key]=field();
 }
 character('}');ws();
 if(cursor!==text.length)fail(400,'invalid_request');
 return answer;
}

function mac(key,scope,value=''){
 return createHmac('sha256',key).update(scope).update('\0').update(value).digest('hex');
}
function proofMatches(got,expected){
 return HEX64(got)&&timingSafeEqual(Buffer.from(got,'hex'),Buffer.from(expected,'hex'));
}
function windowLimit(maxKeys,limit,now,fail){
 const entries=new Map();let nextSweep=0;
 return key=>{
  const at=now();
  if(at>=nextSweep){
   for(const [k,value] of entries)if(value.until<=at)entries.delete(k);
   nextSweep=at+10_000;
  }
  let value=entries.get(key);
  if(!value||value.until<=at){
   if(!value&&entries.size>=maxKeys)fail(429,'try_later');
   value={until:at+60_000,count:0};entries.set(key,value);
  }
  if(value.count>=limit)fail(429,'try_later');
  value.count++;
 };
}

export function makeRecoveryHttp({service,configured,secureCookies,now,fail,reply,readBody,requireUser,sessionUser,tokenFrom,sessionDigest,limitIssue}){
 const guestKey=randomBytes(32);
 const limitBootstrap=windowLimit(1024,16,now,fail);
 const limitSource=windowLimit(1024,12,now,fail);
 const limitTarget=windowLimit(4096,6,now,fail);
 const guestCookie=(value,ttl)=>COOKIE+'='+value+'; Path=/api/account/recovery; HttpOnly; SameSite=Strict; Max-Age='+ttl+(secureCookies?'; Secure':'');
 const issueProof=token=>mac(Buffer.from(token,'hex'),'snake-recovery-v1:issue');
 const guestProof=value=>mac(guestKey,'snake-recovery-v1:redeem',value);
 function checkGuest(req){
  const values=String(req.headers.cookie??'').split(';').map(value=>value.trim()).filter(value=>value.startsWith(COOKIE+'='));
  if(values.length!==1)fail(403,'csrf_rejected');
  const value=values[0].slice(COOKIE.length+1),parts=value.split('.');
  const [expires,nonce]=parts;
  const expiration=Number(expires),left=expiration-now();
  if(parts.length!==2||!/^[0-9]{1,16}$/.test(expires)||!Number.isSafeInteger(expiration)||
     left<=0||left>TTL||!HEX64(nonce)||!proofMatches(req.headers['x-csrf-token'],guestProof(value)))fail(403,'csrf_rejected');
 }
 return async function handleRecovery(req,res,path){
  const route=path.slice(PREFIX.length),method=req.method;
  if((method==='GET'&&(route==='issue-csrf'||route==='redeem-csrf'))||
     (method==='POST'&&(route==='generate'||route==='redeem'))){
   if(!recoveryRequestAllowed(req,configured,method==='POST'))fail(403,'origin_rejected');
   if(route==='issue-csrf'){
    const {id:accountId}=await requireUser(req);
    return reply(res,200,{csrfToken:issueProof(tokenFrom(req)),accountId}),true;
   }
   if(route==='redeem-csrf'){
    limitBootstrap(unmap(req.socket.remoteAddress));
    const value=(now()+TTL)+'.'+randomBytes(32).toString('hex');
    return reply(res,200,{csrfToken:guestProof(value)},{'Set-Cookie':guestCookie(value,TTL/1000)}),true;
   }
   if(route==='generate'){
    limitIssue(req);
    await requireUser(req);
    const token=tokenFrom(req);
    if(!proofMatches(req.headers['x-csrf-token'],issueProof(token)))fail(403,'csrf_rejected');
    const body=await readBody(req,['currentPassword']);
    const outcome=await service.issue({currentPassword:body.currentPassword,sessionDigest:sessionDigest(token)});
    if(outcome.status==='issued')return reply(res,201,{codes:outcome.codes}),true;
    if(outcome.status==='invalid')fail(400,'invalid_request');
    if(outcome.status==='busy')fail(429,'try_later');
    if(outcome.status==='denied')fail(401,'recovery_denied');
    throw Error('recovery_unreachable_outcome');
   }
   limitSource(unmap(req.socket.remoteAddress));
   checkGuest(req);
   if(await sessionUser(req))fail(409,'recovery_account_changed');
   const body=await readBody(req,['username','code','newPassword']);
   if(body.username.length<3||body.username.length>24||/[^A-Za-z0-9_]/.test(body.username))fail(400,'invalid_request');
   const name=body.username.toLowerCase();
   limitTarget(name);
   const outcome=await service.redeem({username:name,code:body.code,newPassword:body.newPassword});
   if(outcome.status==='changed')
    // Never set or clear the auth cookie for a guest response: another tab
    // may have logged in while this admitted reset was in progress.
    return reply(res,200,{ok:true},{'Set-Cookie':guestCookie('',0)}),true;
   if(outcome.status==='invalid')fail(400,'invalid_request');
   if(outcome.status==='busy')fail(429,'try_later');
   if(outcome.status==='denied')fail(401,'recovery_denied');
   throw Error('recovery_unreachable_outcome');
  }
  return false;
 };
}
