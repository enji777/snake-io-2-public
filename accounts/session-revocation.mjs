import {createHmac,timingSafeEqual} from 'node:crypto';

const isHex=value=>typeof value==='string'&&value.length===64&&/^[a-f0-9]{64}$/.test(value);
export function logoutAllOrigin(enabled,origin,secureCookies){
 if(!enabled)return null;
 let url;try{url=new URL(origin);}catch{throw new Error('logout_all_explicit_origin_required');}
 const loopback=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
 if(url.origin!==origin||
    !((url.protocol==='https:'&&secureCookies)||(url.protocol==='http:'&&loopback&&!secureCookies)))
  throw new Error('logout_all_explicit_origin_required');
 return url.origin;
}
export function checkLogoutAllOrigin(req,origin,mutation,fail){
 const sent=req.headers.origin,site=req.headers['sec-fetch-site'];
 if(site==='cross-site'||site==='same-site'||(mutation?sent!==origin:sent!==undefined&&sent!==origin))
  fail(403,'origin_rejected');
}
export function logoutAllCsrf(sessionToken){
 if(!isHex(sessionToken))throw new Error('logout_all_session_required');
 return createHmac('sha256',Buffer.from(sessionToken,'hex')).update('snake-session-csrf-v1:logout-all').digest('hex');
}
export function checkLogoutAllCsrf(req,sessionToken,fail){
 const proof=req.headers['x-csrf-token'];
 if(!isHex(proof)||
    !timingSafeEqual(Buffer.from(proof,'hex'),Buffer.from(logoutAllCsrf(sessionToken),'hex')))fail(403,'csrf_rejected');
}
