import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {makeAccountExportAttachment} from './account-export-attachment.mjs';
import {makeAccountExportReauth} from './account-export-reauth.mjs';
import {validLoginPassword,verifyPasswordRecord} from './password-kdf.mjs';
import {accountExportLocalOrigin,accountExportLocalRequestAllowed} from './account-export-local-http.mjs';

const purpose='own-account-export-v1', postPath='/api/account/export', proofPath='/api/account/export-csrf';
const hex=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
export function makeOwnedPgExportHttp({store,origin,allow,now,fail,reply,readBody,requireUser,tokenHash,limit,tryAcquire}){
 const configured=accountExportLocalOrigin(true,origin,true),key=randomBytes(32),owners=new Map(),sources=new Map();
 const confirmation=row=>createHmac('sha256',key).update([purpose,row.session_digest,row.id,row.auth_epoch].join('\0')).digest('hex');
 const matches=(sent,row)=>hex(sent)&&timingSafeEqual(Buffer.from(sent,'hex'),Buffer.from(confirmation(row),'hex'));
 const admit=(buckets,subject,max)=>{
  const at=now();
  for(const [key,value] of buckets)if(value.until<=at)buckets.delete(key);
  let entry=buckets.get(subject);
  if(!entry){
   if(buckets.size>=128)fail(429,'try_later');
   buckets.set(subject,entry={until:at+60_000,count:0});
  }
  if(++entry.count>max)fail(429,'try_later');
 };
 return async (req,res,path)=>{
  const post=path===postPath&&req.method==='POST',bootstrap=path===proofPath&&req.method==='GET';
  if((!post&&!bootstrap)||req.url!==path||!allow(req))return false;
  if(!accountExportLocalRequestAllowed(req,configured,post))fail(403,'origin_rejected');
  // A read-only CSRF bootstrap (or an invalid proof) should not exhaust
  // the shared password budget and lock out later legitimate sign-ins.
  admit(sources,req.socket.remoteAddress,48);
  const {id}=await requireUser(req),digest=tokenHash(req);
  const credential=await store.loadCredential(digest,id);
  if(!credential)fail(401,'login_required');
  if(bootstrap){reply(res,200,{accountId:id,csrfToken:confirmation(credential)});return true;}
  if(!matches(req.headers['x-snake-export-csrf'],credential))fail(403,'csrf_rejected');
  const {currentPassword}=await readBody(req,['currentPassword']);
  if(!validLoginPassword(currentPassword))fail(400,'invalid_request');
  admit(owners,id,6);limit(req);
  const release=tryAcquire();
  if(!release)fail(429,'try_later');
  let verified;
  try{verified=await verifyPasswordRecord(currentPassword,credential);}finally{release();}
  if(!verified)fail(401,'reauthentication_required');
  const reauthenticatedAt=now();
  const snapshot=await store.readVerifiedSnapshot(digest,credential);
  const owner=String(id);
  if(!snapshot||snapshot.owner!==owner||!allow(req))fail(401,'reauthentication_required');
  // No await or mutable state between the freshly bound SQL result and the
  // one-shot in-process projection/attachment.
  const sessionRef=Object.freeze({}),verdictRef=Object.freeze({});
  const reauth=makeAccountExportReauth({now,capacity:1,ttlMs:15_000,
   inspectKdfVerdict:input=>input.purpose===purpose&&input.sessionRef===sessionRef&&input.verdictRef===verdictRef?
    {purpose,sessionRef,subject:owner,reauthenticatedAt}:null,
   currentSession:input=>input.purpose===purpose&&input.sessionRef===sessionRef?{sessionRef,subject:owner}:null,
  });
  const proof=reauth.issue({sessionRef,verdictRef});
  if(!proof)fail(401,'reauthentication_required');
  const attachment=makeAccountExportAttachment({now,readGrant:reauth.readGrant})({sessionRef,proof,snapshot});
  res.writeHead(200,attachment.headers);
  res.end(attachment.body);
  return true;
 };
}
