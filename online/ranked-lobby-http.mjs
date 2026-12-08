import {createRankedReadyQueue} from './ranked-ready-queue.mjs';
import {RANKED_RULES} from './ranked-policy.mjs';
import {exactRecoveryBody} from '../accounts/recovery-http.mjs';

const paths=new Set(['/ranked/status','/ranked/enqueue','/ranked/ready','/ranked/cancel']);
export const isRankedLobbyPath=path=>paths.has(path);
const opaque=id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id);
const account=id=>Number.isSafeInteger(id)&&id>0;
const clockDefault=()=>Math.floor(performance.now());
const limit=RANKED_RULES.eligiblePriorMatches;
const fail=(status,code)=>{const e=Error(code);e.status=status;throw e;};
const reply=(res,status,value)=>{
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
  'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
 res.end(JSON.stringify(value));
};
const ownLoopback=req=>req.socket?.localAddress==='127.0.0.1'&&req.socket.remoteAddress==='127.0.0.1'&&
 req.socket.encrypted!==true&&req.headers.host==='127.0.0.1:'+req.socket.localPort&&
 req.headersDistinct.host?.length===1&&(req.headersDistinct.origin?.length??0)<=1&&
 (req.headersDistinct['sec-fetch-site']?.length??0)<=1&&
 !Object.keys(req.headers).some(key=>key==='forwarded'||key==='via'||key==='x-real-ip'||key.startsWith('x-forwarded-'));
export const allowRankedLobbyPresentation=ownLoopback;
const noProfile={accountId:null,expected:limit,completed:0,rating:null,canEnroll:false};
const failBody=(status,code)=>fail(status,code);
async function readBody(req,choices){
 if(String(req.headers['content-type']||'').split(';',1)[0].trim().toLowerCase()!=='application/json')
  fail(415,'json_required');
 let size=0;const chunks=[];
 for await(const chunk of req){size+=chunk.length;if(size<=1024)chunks.push(chunk);}
 if(size>1024)fail(413,'body_too_large');
 const bytes=Buffer.concat(chunks);
 if(choices.length===1)return exactRecoveryBody(bytes,choices[0],failBody);
 // Cancel accepts exactly one of two scoped references. Parse solely to
 // select the correct exact-key parser; it still rejects duplicate keys.
 let value;try{value=JSON.parse(bytes.toString('utf8'));}catch{fail(400,'invalid_request');}
 const shape=choices.find(([key])=>value&&typeof value==='object'&&Object.hasOwn(value,key));
 if(!shape)fail(400,'invalid_request');
 return exactRecoveryBody(bytes,shape,failBody);
}
function checkedProfile(row,identity){
 if(!row||row.accountId!==identity.id||!Number.isSafeInteger(row.rating)||
   !Number.isSafeInteger(row.revision)||row.revision<0||
   !Number.isSafeInteger(row.eligiblePriorMatches)||row.eligiblePriorMatches<0||
   typeof row.allowed!=='boolean')fail(503,'ranked_unavailable');
 return row;
}

/** Explicit numeric loopback only. The caller supplies authority-owned reads
 * and a server-only handoff, never a body-supplied profile or wallet action. */
export function createRankedLobbyHttp({sessionUser,readProfile,start,now=clockDefault,readPlay=null}={}){
 if([sessionUser,readProfile,start,now].some(x=>typeof x!=='function')||readPlay!==null&&typeof readPlay!=='function')throw TypeError('ranked_lobby_configuration');
 const queue=createRankedReadyQueue({now}),enrolled=new Map(),handoffs=new Map();
 function prune(){
  const retained=new Set();
  for(const id of enrolled.keys()){
   const view=queue.read(id);
   if(view.state==='idle')enrolled.delete(id);
   else if(view.state==='handoff')retained.add(view.proposalId);
  }
  for(const id of handoffs.keys())if(!retained.has(id))handoffs.delete(id);
 }
 const auth=async req=>{
  const identity=await sessionUser(req);
  return identity&&account(identity.id)?identity:null;
 };
 const dto=(profile,view)=>{
  const completed=Math.min(limit,profile.eligiblePriorMatches);
  const canEnroll=profile.allowed&&completed===limit;
  const running=handoffs.get(view.proposalId);
  const play=readPlay?.(profile.accountId)?.state;
  let state=view.state;
  if(state==='idle'&&!profile.allowed)state='blocked';
  else if(state==='idle'&&completed<limit)state='ineligible';
  else if(state==='handoff'&&running)state=running;
  if(['idle','handoff'].includes(view.state)&&
     ['running','settling','confirmed','blocked'].includes(play))state=play;
  const safe={state,accountId:profile.accountId,expected:limit,completed,rating:profile.rating,canEnroll};
  if(view.state==='searching'){
   safe.ticketId=view.ticketId;safe.offerQuickChoice=view.offerQuickChoice;
  }else if(view.state==='ready_check'){
   safe.proposalId=view.proposalId;safe.ready=view.ready;safe.remainingMs=Math.max(0,view.deadline-now());
  }
  return safe;
 };
 async function stillEligible(player){
  const retained=enrolled.get(player.accountId);
  if(!retained)return false;
  const current=await auth(retained);
  if(!current||current.id!==player.accountId)return false;
  const profile=checkedProfile(await readProfile(current),current);
  if(!profile.allowed||profile.eligiblePriorMatches<limit||profile.rating!==player.rating||
   profile.revision!==player.revision)return null;
  return Object.freeze({accountId:current.id,name:typeof current.name==='string'?current.name:null});
 }
 async function startConfirmed(handoff){
  const id=handoff.proposalId;
  handoffs.set(id,'starting');
  let checked;
  try{
   checked=await Promise.all(handoff.players.map(stillEligible));
   if(!checked.every(Boolean)){
    queue.finishHandoff(id);handoffs.delete(id);prune();return;
   }
  }catch{
   // No durable call has happened. Release the failed admission.
   queue.finishHandoff(id);handoffs.delete(id);prune();return;
  }
  try{
   const result=await start(handoff,Object.freeze({queue,identities:Object.freeze(checked)}));
   handoffs.set(id,result?.state==='running'?'running':'blocked');
   // No release after an uncertain start or a pending duel. The exact
   // workout/runtime owns durable reconciliation; never retry the write here.
  }catch{handoffs.set(id,'blocked');}
 }
 return async function handleRankedLobby(req,res,path){
  if(!paths.has(path))return false;
  if(!ownLoopback(req))return false;
  try{
   if(req.url!==path)fail(400,'invalid_request');
   const write=path!=='/ranked/status';
   if(req.method!==(write?'POST':'GET'))fail(405,'method_not_allowed');
   const origin='http://'+req.headers.host;
   if(![undefined,'same-origin','none'].includes(req.headers['sec-fetch-site'])||
     (write?req.headers.origin!==origin:req.headers.origin!==undefined&&req.headers.origin!==origin))
    fail(403,'origin_rejected');
   const first=await auth(req);
   if(!first){
    if(write)fail(401,'login_required');
    reply(res,200,{state:'guest',...noProfile});return true;
   }
   const self=req.headers['x-snake-account-id'];
   if((write||self!==undefined)&&self!==String(first.id))fail(409,'ranked_account_changed');
   let body;
   if(write)body=await readBody(req,path==='/ranked/enqueue'?[[]]:path==='/ranked/ready'?[['proposalId']]:[['proposalId'],['ticketId']]);
   const profile=checkedProfile(await readProfile(first),first), current=await auth(req);
   if(current?.id!==first.id)fail(409,'ranked_account_changed');
   const id=first.id;
   queue.tick();prune();
   if(path==='/ranked/enqueue'){
    const result=queue.enqueue(profile);
    if(result.outcome==='ineligible')fail(403,'ranked_ineligible');
    if(result.outcome==='ranked_queue_full')fail(503,'ranked_queue_full');
    if(result.outcome==='enrolled'){
     // During bounded enrollment, keep only the credential header needed to
     // revalidate this same session before the second READY starts a duel.
     const cookie=String(req.headers.cookie??'').split(';').map(v=>v.trim())
      .filter(v=>v.startsWith('snake_session=')).join('; ');
     enrolled.set(id,{headers:{cookie}});
     queue.tick();
    }
   }else if(path==='/ranked/ready'){
    if(!opaque(body.proposalId))fail(400,'invalid_request');
    const result=queue.accept(id,body.proposalId);
    if(result.outcome==='unavailable')fail(409,'ranked_proposal_unavailable');
    if(result.handoff)await startConfirmed(result.handoff);
   }else if(path==='/ranked/cancel'){
    if(!opaque(body.proposalId??body.ticketId))fail(400,'invalid_request');
    const result=queue.cancel(id,body);
    if(!['cancelled','declined'].includes(result.outcome))fail(409,'ranked_proposal_unavailable');
    prune();
   }
   reply(res,200,dto(profile,queue.read(id)));
   return true;
  }catch(error){
   if(Number.isInteger(error?.status))reply(res,error.status,{error:error.message});
   else reply(res,503,{error:'ranked_unavailable'});
   return true;
  }
 };
}
