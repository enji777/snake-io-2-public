import {allowRankedLobbyPresentation} from './ranked-lobby-http.mjs';
import {exactRecoveryBody} from '../accounts/recovery-http.mjs';

const paths=new Set(['/ranked/live','/ranked/input','/ranked/leave']);
export const isRankedPlayPath=path=>paths.has(path);
const validMatch=id=>typeof id==='string'&&/^rank_[0-9a-f]{64}$/.test(id);
const fail=(status,code)=>{const e=Error(code);e.status=status;throw e;};
const reply=(res,status,value)=>{
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
  'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
 res.end(JSON.stringify(value));
};
async function readBody(req,leave){
 if(String(req.headers['content-type']||'').split(';',1)[0].trim().toLowerCase()!=='application/json')
  fail(415,'json_required');
 let size=0;const chunks=[];
 for await(const chunk of req){size+=chunk.length;if(size<=512)chunks.push(chunk);}
 if(size>512)fail(413,'body_too_large');
 const bytes=Buffer.concat(chunks);
 const keys=leave?['matchId']:['matchId','seq','angle'];
 if(leave)return exactRecoveryBody(bytes,keys,fail);
 let dto;
 try{dto=JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes));}
 catch{fail(400,'invalid_request');}
 if(!dto||typeof dto!=='object'||Array.isArray(dto)||Object.keys(dto).length!==3||
   !keys.every(key=>Object.hasOwn(dto,key))||!Number.isSafeInteger(dto.seq)||dto.seq<1||
   !Number.isFinite(dto.angle)||Math.abs(dto.angle)>Math.PI)fail(400,'invalid_request');
 return dto;
}
/** Account-private local play transport. A confirmed match remains isolated
 * from the ordinary game, and no account/world IDs are accepted as identity. */
export function createRankedPlayHttp({sessionUser,runtime}={}){
 if(typeof sessionUser!=='function'||['view','subscribe','input','leave'].some(k=>typeof runtime?.[k]!=='function'))
  throw TypeError('ranked_play_configuration');
 const streams=new Set();
 const owner=async req=>{
  const current=await sessionUser(req);
  return Number.isSafeInteger(current?.id)&&current.id>0?current.id:null;
 };
 async function playStream(req,res,id){
  let latest=null,off=null,checking=false,checkingTimer=null,started=false,paused=false,closed=false;
  const close=()=>{
   if(closed)return;
   closed=true;streams.delete(close);clearInterval(checkingTimer);off?.();
   if(!res.destroyed&&!res.writableEnded&&started)res.end();
  };
  const hostCookie=String(req.headers.cookie??'').split(';').map(s=>s.trim())
   .filter(s=>s.startsWith('snake_session=')).join('; ');
  const outbound=frame=>{
   if(closed)return;
   latest=frame;
   if(started&&!paused){
    const value={...latest,accountId:id};
    latest=null;paused=!res.write('event: state\ndata: '+JSON.stringify(value)+'\n\n');
   }
  };
  off=runtime.subscribe(id,outbound);
  if(typeof off!=='function')fail(503,'ranked_stream_unavailable');
  try{
   streams.add(close);res.on('close',close);res.on('error',close);
   res.on('drain',()=>{paused=false;if(latest)outbound(latest);});
   res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store, no-transform',
    'X-Accel-Buffering':'no','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
   started=true;
   outbound(latest??runtime.view(id));
   // Re-check the original authenticated session, not a different browser
   // account after rotation. Release presence promptly on revocation.
   checkingTimer=setInterval(async()=>{
    if(checking||closed)return;
    checking=true;
    try{if(await owner({headers:{cookie:hostCookie}})!==id)close();}
    catch{close();}
    finally{checking=false;}
   },1250);
   checkingTimer.unref?.();
  }catch(error){close();throw error;}
 }
 const handle=async function handleRankedPlay(req,res,path){
  if(!paths.has(path)||!allowRankedLobbyPresentation(req))return false;
  try{
   if(req.url!==path)fail(400,'invalid_request');
   const write=path!=='/ranked/live',origin='http://'+req.headers.host;
   if(req.method!==(write?'POST':'GET'))fail(405,'method_not_allowed');
   if(![undefined,'same-origin','none'].includes(req.headers['sec-fetch-site'])||
      (write?req.headers.origin!==origin:req.headers.origin!==undefined&&req.headers.origin!==origin))
    fail(403,'origin_rejected');
   const id=await owner(req);
   if(id===null)fail(401,'login_required');
   const self=req.headers['x-snake-account-id'];
   if((write||self!==undefined)&&self!==String(id))fail(409,'ranked_account_changed');
   if(!write){
    await playStream(req,res,id);return true;
   }
   const leave=path==='/ranked/leave',body=await readBody(req,leave);
   if(!validMatch(body.matchId))fail(400,'invalid_request');
   if(await owner(req)!==id)fail(409,'ranked_account_changed');
   const outcome=leave?runtime.leave(id,body.matchId):runtime.input(id,body.matchId,{seq:body.seq,angle:body.angle});
   if(!['ok','stale'].includes(outcome)){
    const status=outcome==='limited'?429:outcome==='invalid'?400:409;
    fail(status,status===429?'ranked_input_limited':status===400?'invalid_request':'ranked_match_unavailable');
   }
   reply(res,200,{ok:true,outcome});
   return true;
  }catch(error){
   if(res.headersSent){if(!res.destroyed)res.destroy();}
   else if(Number.isInteger(error?.status))reply(res,error.status,{error:error.message});
   else reply(res,503,{error:'ranked_unavailable'});
   return true;
  }
 };
 return Object.assign(handle,{close(){for(const close of streams)close();}});
}
