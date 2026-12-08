import {allowRankedLobbyPresentation} from './ranked-lobby-http.mjs';
import {exactRecoveryBody} from '../accounts/recovery-http.mjs';

const paths=new Set(['/clan-play/status','/clan-play/ready','/clan-play/cancel','/clan-play/input','/clan-play/live','/clan-play/history']);
export const isClanTeamPlayPath=path=>paths.has(path);
const challenge=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const match=/^clan_[0-9a-f]{64}$/;
const fail=(status,message)=>{const e=Error(message);e.status=status;throw e;};
const reply=(res,status,value)=>{
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
  'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
 res.end(JSON.stringify(value));
};
async function readBody(req,input,allowCupPlay){
 if(String(req.headers['content-type']||'').split(';',1)[0].trim().toLowerCase()!=='application/json')
  fail(415,'json_required');
 let size=0;const chunks=[];
 for await(const chunk of req){size+=chunk.length;if(size<=512)chunks.push(chunk);}
 if(size>512)fail(413,'body_too_large');
 const bytes=Buffer.concat(chunks);
 if(!input){
  if(allowCupPlay){
   let text;
   try{text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);}catch{fail(400,'invalid_request');}
   const ws='[\\t\\r\\n ]*';
   const challengeField='"challengeId"'+ws+':'+ws+'"('+challenge.source.slice(1,-1)+')"';
   const slotField='"cupGame"'+ws+':'+ws+'([1-3])';
   const shape=(a,b)=>new RegExp('^'+ws+'\\{'+ws+a+ws+','+ws+b+ws+'\\}'+ws+'$').exec(text);
   const main=shape(challengeField,slotField);
   if(main)return {challengeId:main[1],cupGame:Number(main[2])};
   const reverse=shape(slotField,challengeField);
   if(reverse)return {challengeId:reverse[2],cupGame:Number(reverse[1])};
  }
  const value=exactRecoveryBody(bytes,['challengeId'],fail);
  if(!challenge.test(value.challengeId))fail(400,'invalid_request');
  return value;
 }
 let value;try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes));}
 catch{fail(400,'invalid_request');}
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==3||
   !['matchId','seq','angle'].every(key=>Object.hasOwn(value,key))||
   typeof value.matchId!=='string'||!match.test(value.matchId)||!Number.isSafeInteger(value.seq)||value.seq<=0||
   !Number.isFinite(value.angle)||Math.abs(value.angle)>Math.PI)fail(400,'invalid_request');
 return value;
}

/** All game authority and eligibility come from the trusted local runtime.
 * Status/stream IDs only route an authenticated participant's own state. */
export function createClanTeamPlayHttp({sessionUser,runtime,readHistory=null,allowCupPlay=false,tournamentSessionCookie=false}={}){
 if(typeof sessionUser!=='function'||readHistory!==null&&typeof readHistory!=='function'||
   ['view','subscribe','input','ready','cancel'].some(k=>typeof runtime?.[k]!=='function'))
  throw TypeError('clan_team_transport_configuration');
 const streams=new Set();
 const identity=async req=>{
  const id=(await sessionUser(req))?.id;
  return Number.isSafeInteger(id)&&id>0?id:null;
 };
 async function stream(req,res,id){
  const initial=await runtime.view(id);
  if(initial.state!=='running'&&initial.state!=='finished')fail(409,'clan_team_match_unavailable');
  let off,authTimer,latest=initial,started=false,paused=false,closed=false,checking=false;
  const close=()=>{
   if(closed)return;
   closed=true;streams.delete(close);clearInterval(authTimer);off?.();
   if(started&&!res.destroyed&&!res.writableEnded)res.end();
  };
  const cookie=String(req.headers.cookie??'').split(';').map(s=>s.trim())
   .filter(s=>s.startsWith(tournamentSessionCookie?'snake_tournament_session=':'snake_session=')).join('; ');
  const outbound=value=>{
   if(closed)return;
   latest=value;
   if(started&&!paused){
    const current={...latest,accountId:id};
    latest=null;paused=!res.write('event: state\ndata: '+JSON.stringify(current)+'\n\n');
   }
  };
  off=runtime.subscribe(id,outbound);
  if(typeof off!=='function')fail(503,'clan_team_stream_unavailable');
  try{
   streams.add(close);res.on('close',close);res.on('error',close);
   res.on('drain',()=>{paused=false;if(latest)outbound(latest);});
   res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store, no-transform',
    'X-Accel-Buffering':'no','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'});
   started=true;outbound(latest??initial);
   authTimer=setInterval(async()=>{
    if(checking||closed)return;
    checking=true;
    try{if(await identity({headers:{cookie}})!==id)close();}
    catch{close();}
    finally{checking=false;}
   },1250);
   authTimer.unref?.();
  }catch(error){close();throw error;}
 }
 const handler=async(req,res,path)=>{
  if(!paths.has(path)||!allowRankedLobbyPresentation(req))return false;
  const history=path==='/clan-play/history';
  if(history&&!readHistory)return false;
  try{
   if(req.url!==path)fail(400,'invalid_request');
   const write=!history&&path!=='/clan-play/status'&&path!=='/clan-play/live',origin='http://'+req.headers.host;
   if(req.method!==(write?'POST':'GET'))fail(405,'method_not_allowed');
   if(![undefined,'same-origin','none'].includes(req.headers['sec-fetch-site'])||
      (write?req.headers.origin!==origin:req.headers.origin!==undefined&&req.headers.origin!==origin))
    fail(403,'origin_rejected');
   const id=await identity(req),self=req.headers['x-snake-account-id'];
   if(id===null){
    if(history){reply(res,200,{accountId:null,match:null});return true;}
    if(path!=='/clan-play/status')fail(401,'login_required');
    reply(res,200,{state:'guest',accountId:null});return true;
   }
   if((write||self!==undefined)&&self!==String(id))fail(409,'clan_team_account_changed');
   if(history){
    const value=await readHistory(id);
    if(await identity(req)!==id)fail(409,'clan_team_account_changed');
    reply(res,200,{accountId:id,match:terminalHistory(value)});return true;
   }
   if(path==='/clan-play/live'){
    await stream(req,res,id);return true;
   }
   if(!write){
    const value=await runtime.view(id);
    if(await identity(req)!==id)fail(409,'clan_team_account_changed');
    reply(res,200,{...withoutFrame(value),accountId:id});return true;
   }
   const input=path==='/clan-play/input',body=await readBody(req,input,allowCupPlay);
   if(await identity(req)!==id)fail(409,'clan_team_account_changed');
   if(input){
    const result=runtime.input(id,body.matchId,{seq:body.seq,angle:body.angle});
    if(!['ok','stale'].includes(result))fail(result==='limited'?429:409,'clan_team_input_unavailable');
    reply(res,200,{ok:true,outcome:result});
   }else{
    const value=await runtime[path==='/clan-play/ready'?'ready':'cancel'](id,body.challengeId,body.cupGame??null);
    reply(res,200,{...withoutFrame(value),accountId:id});
   }
   return true;
  }catch(error){
   if(res.headersSent){if(!res.destroyed)res.destroy();}
   else if(Number.isInteger(error?.status))reply(res,error.status,{error:error.message});
   else reply(res,503,{error:'clan_team_unavailable'});
   return true;
  }
 };
 return Object.assign(handler,{close(){for(const close of streams)close();}});
}
function withoutFrame(value){
 // Status exchange should not pass on high-volume scene data; a fresh
 // authorized SSE stream is the only source of motion and final frames.
 const {snapshot,seatId,...status}=value;
 return status;
}

function terminalHistory(value){
 if(!value||value.state==='running')return null;
 const {state,challengeId,matchId,team,playedAt,result,cupGame}=value;
 if(!['finished','aborted'].includes(state)||typeof challengeId!=='string'||!challenge.test(challengeId)||
   typeof matchId!=='string'||!match.test(matchId)||!['amber','mint'].includes(team)||
   !Number.isSafeInteger(playedAt)||playedAt<0)fail(503,'clan_team_history_unavailable');
 if(cupGame!==undefined&&![1,2,3].includes(cupGame))fail(503,'clan_team_history_unavailable');
 const cup=cupGame===undefined?{}:{cupGame};
 if(state==='aborted')return {state,challengeId,matchId,team,playedAt,...cup,result:null};
 if(!result||result.cause!=='time'||![null,'amber','mint'].includes(result.winner)||
   !Array.isArray(result.teams)||result.teams.length!==2)fail(503,'clan_team_history_unavailable');
 const seen=new Set(),teams=result.teams.map(x=>{
  if(!x||!['amber','mint'].includes(x.team)||seen.has(x.team)||!Number.isSafeInteger(x.score)||x.score<0)
   fail(503,'clan_team_history_unavailable');
  seen.add(x.team);return {team:x.team,color:x.team==='amber'?'#f6ac63':'#7df0b6',score:x.score};
 });
 const {winner}=result;
 return {state,challengeId,matchId,team,playedAt,...cup,result:{cause:'time',winner,teams,
  outcome:winner===null?'draw':winner===team?'win':'loss'}};
}
