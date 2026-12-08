import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';

export const MATCH_HISTORY_PAGE_SIZE=20;
const route='/api/account/history';
const parameter=/^\/api\/account\/history\?(?:arena=(night|ice)(?:&before=([A-Za-z0-9_-]{48,200}))?|before=([A-Za-z0-9_-]{48,200}))$/;
const matchId=/^[A-Za-z0-9_-]{8,80}$/;
const validPosition=p=>Number.isSafeInteger(p?.time)&&p.time>=0&&typeof p.id==='string'&&matchId.test(p.id);
const badCursor=()=>new Error('invalid_history_cursor');

export function makeMatchHistoryPager(){
 // Cursors are ephemeral navigation state, not session credentials. Every
 // page is authenticated separately. Don't expose the backing receipt ID.
 const key=randomBytes(32);
 const scope=(accountId,arena)=>{
  if(!Number.isSafeInteger(accountId)||accountId<=0)throw new TypeError('invalid history account');
  if(arena!==null&&arena!=='night'&&arena!=='ice')throw new TypeError('invalid history arena');
  return Buffer.from('snake-match-history/v1:'+accountId+(arena===null?'':':'+arena));
 };
 function seal(aad,position){
  const nonce=randomBytes(12);
  const c=createCipheriv('aes-256-gcm',key,nonce);
  c.setAAD(aad);
  const body=Buffer.concat([c.update(JSON.stringify([position.time,position.id]),'utf8'),c.final()]);
  return Buffer.concat([nonce,c.getAuthTag(),body]).toString('base64url');
 }
 function read(rawUrl,accountId){
  if(rawUrl===route){scope(accountId,null);return {arena:null,before:null};}
  const matched=typeof rawUrl==='string'&&rawUrl.length<=route.length+220&&parameter.exec(rawUrl);
  if(!matched||matched[0]!==rawUrl)throw badCursor();
  const arena=matched[1]??null,token=matched[2]??matched[3];
  const aad=scope(accountId,arena);
  if(!token)return {arena,before:null};
  try{
   const bytes=Buffer.from(token,'base64url');
   if(bytes.toString('base64url')!==token)throw badCursor();
   const c=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));
   c.setAAD(aad);c.setAuthTag(bytes.subarray(12,28));
   const value=JSON.parse(Buffer.concat([c.update(bytes.subarray(28)),c.final()]).toString('utf8'));
   if(!Array.isArray(value)||value.length!==2)throw badCursor();
   const [time,id]=value;
   if(!validPosition({time,id}))throw badCursor();
   return {arena,before:{time,id}};
  }catch{throw badCursor();}
 }
 function page(accountId,rows,arena=null){
  const aad=scope(accountId,arena);
  if(!Array.isArray(rows)||rows.length>MATCH_HISTORY_PAGE_SIZE+1||
     rows.some(row=>!validPosition(row?.position)||!row.match||typeof row.match!=='object'))throw new TypeError('invalid history rows');
  const visible=rows.slice(0,MATCH_HISTORY_PAGE_SIZE);
  return {matches:visible.map(({match})=>match),
   nextCursor:rows.length>visible.length?seal(aad,visible.at(-1).position):null};
 }
 return Object.freeze({read,page});
}
