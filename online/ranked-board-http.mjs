import {allowRankedLobbyPresentation} from './ranked-lobby-http.mjs';
import {exactRecoveryBody} from '../accounts/recovery-http.mjs';

const paths=new Set(['/ranked/board','/ranked/board/alias']);
export const isRankedBoardPath=path=>paths.has(path);
const validSeason=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(s);
const validText=s=>typeof s==='string'&&[...s].length>=3&&[...s].length<=24&&
 /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _-]*[\p{L}\p{M}\p{N}]$/u.test(s);
const account=id=>Number.isSafeInteger(id)&&id>0;
const natural=i=>Number.isSafeInteger(i)&&i>=0;
const offsetCap=1000,pageLength=10;
const fail=(status,message)=>{const e=Error(message);e.status=status;throw e;};
const reply=(res,status,value)=>{
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
  'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
 res.end(JSON.stringify(value));
};
async function aliasBody(req){
 if(String(req.headers['content-type']||'').split(';',1)[0].trim().toLowerCase()!=='application/json')
  fail(415,'json_required');
 let size=0;const chunks=[];
 for await(const chunk of req){size+=chunk.length;if(size<=512)chunks.push(chunk);}
 if(size>512)fail(413,'body_too_large');
 const {displayName}=exactRecoveryBody(Buffer.concat(chunks),['displayName'],fail);
 const normalized=displayName.normalize('NFC').trim().replace(/ +/g,' ');
 if(normalized!==''&&!validText(normalized))fail(400,'ranked_alias_invalid');
 // An explicit empty input is the only withdrawal request. No accidental
 // withdrawal from whitespace-only form submissions.
 if(normalized===''&&displayName!=='')fail(400,'ranked_alias_invalid');
 return normalized||null;
}
function checkedPage(page,offset){
 if(!page||!Array.isArray(page.rows)||page.rows.length>pageLength||
  page.nextOffset!==null&&(!natural(page.nextOffset)||page.nextOffset<=offset||page.nextOffset>offsetCap))
  fail(503,'ranked_board_unavailable');
 return {rows:page.rows.map(row=>{
  if(!row||!natural(row.place)||row.place<1||!validText(row.displayName)||
    !Number.isSafeInteger(row.rating)||!natural(row.played)||row.played<10||
    row.updatedAt!==null&&!natural(row.updatedAt))fail(503,'ranked_board_unavailable');
  const {place,displayName,rating,played,updatedAt}=row;
  return {place,displayName,rating,played,updatedAt};
 }),nextOffset:page.nextOffset};
}
function checkedMine(row){
 if(!row||row.alias!==null&&!validText(row.alias))fail(503,'ranked_board_unavailable');
 return row.alias;
}
function pageOffset(url){
 let n=0,offset=0;
 for(const [key,value] of url.searchParams){
  n++;
  if(n!==1||key!=='offset'||!/^(?:0|[1-9][0-9]{0,3})$/.test(value))fail(400,'invalid_request');
  offset=Number(value);
  if(offset>offsetCap)fail(400,'invalid_request');
 }
 return offset;
}

/** Local, explicitly published alias only. A guest receives no player's
 * account id, login, wallet, own-settings projection or hidden rows. */
export function createRankedBoardHttp({sessionUser,board}={}){
 if(typeof sessionUser!=='function'||!validSeason(board?.seasonId)||
  ['mine','setAlias','page'].some(k=>typeof board[k]!=='function'))throw TypeError('ranked_board_configuration');
 const seasonId=board.seasonId;
 const identity=async req=>{
  const who=await sessionUser(req);
  return account(who?.id)?who.id:null;
 };
 return async function handleRankedBoard(req,res,url){
  const path=url.pathname;
  if(!paths.has(path)||!allowRankedLobbyPresentation(req))return false;
  try{
   const write=path==='/ranked/board/alias';
   if(req.method!==(write?'POST':'GET'))fail(405,'method_not_allowed');
   if(req.url!==path+url.search||(write&&url.search))fail(400,'invalid_request');
   const origin='http://'+req.headers.host;
   if(![undefined,'same-origin','none'].includes(req.headers['sec-fetch-site'])||
      (write?req.headers.origin!==origin:req.headers.origin!==undefined&&req.headers.origin!==origin))
    fail(403,'origin_rejected');
   const id=await identity(req),self=req.headers['x-snake-account-id'];
   if(write&&id===null)fail(401,'login_required');
   if((write||self!==undefined)&&self!==String(id))fail(409,'ranked_account_changed');
   if(write){
    const alias=await aliasBody(req);
    if(await identity(req)!==id)fail(409,'ranked_account_changed');
    let displayName;
    try{displayName=checkedMine(await board.setAlias(id,alias));}
    catch(error){
     if(['ranked_alias_taken','ranked_display_name_taken','ranked_alias_unavailable'].includes(error?.message))
      fail(409,'ranked_alias_taken');
     if(['ranked_alias_invalid','invalid_ranked_alias','invalid_ranked_display_name'].includes(error?.message))
      fail(400,'ranked_alias_invalid');
     throw error;
    }
    reply(res,200,{self:{accountId:id,displayName}});
   }else{
    const offset=pageOffset(url);
    const [page,mine]=await Promise.all([board.page(seasonId,{offset,limit:pageLength}),
     id===null?null:board.mine(id)]);
    const current=await identity(req);
    if(current!==id)fail(409,'ranked_account_changed');
    const selfView=id===null?null:{accountId:id,displayName:checkedMine(mine)};
    reply(res,200,{seasonId,...checkedPage(page,offset),self:selfView});
   }
   return true;
  }catch(error){
   if(Number.isInteger(error?.status))reply(res,error.status,{error:error.message});
   else reply(res,503,{error:'ranked_board_unavailable'});
   return true;
  }
 };
}
