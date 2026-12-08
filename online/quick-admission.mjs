import {createHash,createHmac,randomBytes} from 'node:crypto';

const header='x-snake-quick-attempt';
const leaseMs=75_000;
const maxAttempts=1024;

// Fixed-width canonical base64url for 32 random bytes. Only the digest is
// indexed; the caller's short-lived proof is never part of a URL or record.
const proofPattern=/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/u;
export function quickAttempt(req,origin){
 let supplied=false,proof;
 for(let i=0;i<req.rawHeaders.length;i+=2){
  if(req.rawHeaders[i].toLowerCase()!==header)continue;
  if(supplied)return {error:'invalid_quick_attempt'};
  supplied=true;proof=req.rawHeaders[i+1];
 }
 if(!supplied)return null;
 if(req.headers.origin!==origin||req.headers['sec-fetch-site']==='cross-site')
   return {error:'origin_rejected'};
 if(typeof proof!=='string'||!proofPattern.test(proof))return {error:'invalid_quick_attempt'};
 return {digest:createHash('sha256').update(proof).digest('hex')};
}

export function makeQuickAdmissions({capacity=maxAttempts,ttl=leaseMs}={}){
 const entries=new Map(),instanceKey=randomBytes(32);
 const keyFor=(digest,p)=>createHmac('sha256',instanceKey).update('quick-admission-v1:').update(digest)
   .update(':').update(p.id).digest('base64url');
 function prune(now){
  // Insertion order also orders expiry; committed records never extend it.
  for(const [digest,record] of entries){
   if(now<record.until)break;
   entries.delete(digest);
  }
 }
 return {
  prune,
  find(digest,now){
   const record=entries.get(digest);
   if(!record||now>=record.until)return null;
   return record;
  },
  available(now){prune(now);return entries.size<capacity;},
  record(digest,room,p,now){
   const key=keyFor(digest,p);
   entries.set(digest,{roomCode:room.code,seat:p.id,arena:room.arena,until:now+ttl});
   return key;
  },
  keyFor
 };
}
