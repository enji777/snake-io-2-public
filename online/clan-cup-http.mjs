import {exactRecoveryBody} from '../accounts/recovery-http.mjs';

export const isClanCupPath=path=>['/clan-cup/status','/clan-cup/register','/clan-cup/consent','/clan-cup/progress','/clan-cup/withdraw','/clan-cup/draft','/clan-cup/draft/send'].includes(path);
const clientErrors=new Set(['invalid_request','login_required','clan_owner_required','clan_cup_unavailable',
 'method_not_allowed','origin_rejected','clan_cup_account_changed','json_required','body_too_large',
 'clan_cup_consent_unavailable','clan_cup_draft_unavailable','clan_challenge_unavailable']);
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const response=(res,status,value)=>{
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
  'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
 res.end(JSON.stringify(value));
};
async function readBytes(req){
 if(String(req.headers['content-type']??'').split(';',1)[0].trim().toLowerCase()!=='application/json')
  fail(415,'json_required');
 const chunks=[];
 let n=0;
 for await(const chunk of req){n+=chunk.length;if(n<=512)chunks.push(chunk);}
 if(n>512)fail(413,'body_too_large');
 return Buffer.concat(chunks);
}
const uuid='[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const spaces='[\\t\\r\\n ]*';
const gameField='"game"'+spaces+':'+spaces+'([1-3])';
const challengeField='"challengeId"'+spaces+':'+spaces+'"('+uuid+')"';
const gameFirst=new RegExp('^'+spaces+'\\{'+spaces+gameField+spaces+','+spaces+challengeField+spaces+'\\}'+spaces+'$');
const challengeFirst=new RegExp('^'+spaces+'\\{'+spaces+challengeField+spaces+','+spaces+gameField+spaces+'\\}'+spaces+'$');
function readConsentBody(bytes){
 let text;
 try{text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);}catch{fail(400,'invalid_request');}
 // Two fixed primitive fields, strict slot and UUID, no duplicate keys.
 const ordinary=gameFirst.exec(text);
 if(ordinary)return {game:Number(ordinary[1]),challengeId:ordinary[2]};
 const reversed=challengeFirst.exec(text);
 if(reversed)return {game:Number(reversed[2]),challengeId:reversed[1]};
 fail(400,'invalid_request');
}

// The unified server invokes this only on a verified private loopback request.
// SQLite queries are synchronous, and the session is re-read inside the store's
// transaction before committing registration or consent.
export function createClanCupHttp({sessionUser,store,consent=null,progress=null,draft=null,readRoster}){
 if(typeof sessionUser!=='function'||typeof store?.read!=='function'||typeof store?.register!=='function'||
   consent!==null&&[consent.read,consent.consent,readRoster].some(fn=>typeof fn!=='function')||
   progress!==null&&typeof progress.read!=='function'||draft!==null&&[draft.read,draft.send].some(fn=>typeof fn!=='function'))
  throw Error('clan_cup_configuration');
 function consentStatus(identify){
  const roster=readRoster(identify());
  if(!roster)return null;
  for(const game of [1,2,3]){
   try{return consent.read(identify,{game,challengeId:roster.challengeId});}
   catch(error){if(error?.status!==409||error.message!=='clan_cup_consent_unavailable')throw error;}
  }
  return null;
 }
 return async(req,res,path)=>{
  const consentRoute=path==='/clan-cup/consent';
  const progressRoute=path==='/clan-cup/progress';
  const draftRoute=path==='/clan-cup/draft';
  const draftSend=path==='/clan-cup/draft/send';
  const withdrawal=path==='/clan-cup/withdraw';
  if((consentRoute&&!consent)||(progressRoute&&!progress)||(withdrawal&&!consent?.withdraw)||((draftRoute||draftSend)&&!draft))return false;
  try{
   if(req.url!==path)fail(400,'invalid_request');
   const write=draftSend||withdrawal||path==='/clan-cup/register'||(consentRoute&&req.method==='POST');
   const origin='http://'+req.headers.host;
   if(req.method!==(write?'POST':'GET'))fail(405,'method_not_allowed');
   if(![undefined,'same-origin','none'].includes(req.headers['sec-fetch-site'])||
      (write?req.headers.origin!==origin:req.headers.origin!==undefined&&req.headers.origin!==origin))
    fail(403,'origin_rejected');
   const self=req.headers['x-snake-account-id'];
   const id=sessionUser(req)?.id;
   if(!Number.isSafeInteger(id)||id<=0)fail(401,'login_required');
   if((write||self!==undefined)&&((req.headersDistinct['x-snake-account-id']?.length??0)!==1||self!==String(id)))
    fail(409,'clan_cup_account_changed');
   const identify=()=>{
    if(sessionUser(req)?.id!==id)fail(409,'clan_cup_account_changed');
    return id;
   };
   if(draftRoute)response(res,200,{accountId:id,draft:draft.read(identify)});
   else if(draftSend){
    const body=exactRecoveryBody(await readBytes(req),['game','opponentTag'],fail);
    const value=draft.send(identify,body);
    response(res,201,{...value,accountId:id});
   }
   else if(progressRoute)response(res,200,{...progress.read(identify),accountId:id});
   else if(withdrawal)response(res,200,{accountId:id,consent:consent.withdraw(identify,readConsentBody(await readBytes(req)))});
   else if(consentRoute){
    const value=write?consent.consent(identify,readConsentBody(await readBytes(req))):consentStatus(identify);
    response(res,200,{accountId:id,consent:value});
   }else{
    const value=write?store.register(identify,exactRecoveryBody(await readBytes(req),['teammate'],fail)):store.read(identify);
    response(res,200,{...value,accountId:id});
   }
  }catch(error){
   if(res.headersSent){if(!res.destroyed)res.destroy();}
   else if(clientErrors.has(error?.message)&&Number.isInteger(error?.status))response(res,error.status,{error:error.message});
   else response(res,503,{error:'clan_cup_unavailable'});
  }
  return true;
 };
}
