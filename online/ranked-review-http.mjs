import {allowRankedLobbyPresentation} from './ranked-lobby-http.mjs';
import {exactRecoveryBody} from '../accounts/recovery-http.mjs';
export const isRankedReviewPath=path=>path==='/ranked/review';
const match=id=>typeof id==='string'&&/^rank_[0-9a-f]{64}$/.test(id);
const reasons=new Set(['connection','result','conduct']);
const fail=(status,message)=>{const e=Error(message);e.status=status;throw e;};
const reply=(res,status,value)=>{
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
  'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
 res.end(JSON.stringify(value));
};
async function readBody(req){
 if(String(req.headers['content-type']||'').split(';',1)[0].trim().toLowerCase()!=='application/json')
  fail(415,'json_required');
 let size=0;const chunks=[];
 for await(const chunk of req){size+=chunk.length;if(size<=512)chunks.push(chunk);}
 if(size>512)fail(413,'body_too_large');
 return exactRecoveryBody(Buffer.concat(chunks),['matchId','reason'],fail);
}
function checked(value){
 if(!value||typeof value.canSubmit!=='boolean')fail(503,'ranked_review_unavailable');
 if(value.ticket===null)return {canSubmit:value.canSubmit,ticket:null};
 const ticket=value.ticket;
 if(value.canSubmit||!ticket||!['open','reviewed'].includes(ticket.status)||!reasons.has(ticket.reason)||
    !Number.isSafeInteger(ticket.createdAt)||ticket.createdAt<0)fail(503,'ranked_review_unavailable');
 const {status,reason,createdAt}=ticket;
 if(status==='open')return {canSubmit:false,ticket:{status,reason,createdAt}};
 const {decision,resolvedAt}=ticket;
 if(!['reviewed_no_change','needs_escalation'].includes(decision)||
    !Number.isSafeInteger(resolvedAt)||resolvedAt<createdAt)fail(503,'ranked_review_unavailable');
 return {canSubmit:false,ticket:{status,reason,createdAt,decision,resolvedAt}};
}
export function createRankedReviewHttp({sessionUser,review}={}){
 if(typeof sessionUser!=='function'||typeof review?.mine!=='function'||typeof review?.submit!=='function')
  throw TypeError('ranked_review_configuration');
 const identity=async req=>{
  const id=(await sessionUser(req))?.id;
  return Number.isSafeInteger(id)&&id>0?id:null;
 };
 return async function handleRankedReview(req,res,url){
  const path=url.pathname;
  if(!isRankedReviewPath(path)||!allowRankedLobbyPresentation(req))return false;
  try{
   const write=req.method==='POST';
   if(!write&&req.method!=='GET')fail(405,'method_not_allowed');
   if(req.url!==path+url.search||(write&&url.search))fail(400,'invalid_request');
   const origin='http://'+req.headers.host;
   if(![undefined,'same-origin','none'].includes(req.headers['sec-fetch-site'])||
      (write?req.headers.origin!==origin:req.headers.origin!==undefined&&req.headers.origin!==origin))
    fail(403,'origin_rejected');
   const id=await identity(req),self=req.headers['x-snake-account-id'];
   if(id===null)fail(401,'login_required');
   if((write||self!==undefined)&&self!==String(id))fail(409,'ranked_account_changed');
   let output;
   if(write){
    const value=await readBody(req);
    if(!match(value.matchId)||!reasons.has(value.reason))fail(400,'invalid_request');
    if(await identity(req)!==id)fail(409,'ranked_account_changed');
    try{output=checked(await review.submit(id,value.matchId,value.reason));}
    catch(error){
     if(error?.message==='ranked_review_conflict')fail(409,'ranked_review_conflict');
     if(error?.message==='ranked_review_unavailable')fail(409,'ranked_review_unavailable');
     throw error;
    }
   }else{
    const params=[...url.searchParams.entries()];
    if(params.length!==1||params[0][0]!=='matchId'||!match(params[0][1]))fail(400,'invalid_request');
    output=checked(await review.mine(id,params[0][1]));
    if(await identity(req)!==id)fail(409,'ranked_account_changed');
   }
   reply(res,200,{accountId:id,...output});
  }catch(error){
   if(Number.isInteger(error?.status))reply(res,error.status,{error:error.message});
   else reply(res,503,{error:'ranked_review_unavailable'});
  }
  return true;
 };
}
