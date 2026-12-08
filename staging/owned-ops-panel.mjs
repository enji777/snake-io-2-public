import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';

const ttl=900,maximum=10_000,hex=/^[a-f0-9]{64}$/;
const sha=x=>createHash('sha256').update(x).digest('hex');
const eq=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&
 timingSafeEqual(Buffer.from(a,'ascii'),Buffer.from(b,'ascii'));
const count=n=>Number.isSafeInteger(n)&&n>=0&&n<=maximum;
const skin=':root{color-scheme:dark;font:1rem system-ui;background:#102019;color:#edf9ed}main{max-width:38rem;margin:6vh auto;padding:1rem}input,button{padding:.75rem;font:inherit}dd{font-weight:bold;margin:0 0 .7rem}a{color:#bcf393}';
const page=body=>'<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Состояние «Змейки»</title><style>'+skin+'</style><main><h1>Состояние «Змейки»</h1>'+body+'</main>';
const form=message=>page('<p>Нужен отдельный код оператора.</p><form method="post" action="/ops/access"><label for="ops-code">Код оператора</label><p><input id="ops-code" name="code" type="password" maxlength="64" required autocomplete="off"></p><button>Открыть панель</button></form><p role="status">'+message+'</p>');
function gameCookie(req){
 const candidates=String(req.headers.cookie??'').split(';').map(x=>x.trim()).filter(x=>x.startsWith('snake_staging='));
 return candidates.length===1?candidates[0]:null;
}
function tokenCookie(req){
 const candidates=String(req.headers.cookie??'').split(';').map(x=>x.trim()).filter(x=>x.startsWith('snake_ops='));
 return candidates.length===1?candidates[0].slice('snake_ops='.length):null;
}
function send(res,status,body,json=false,extra={}){
 res.writeHead(status,{'Content-Type':json?'application/json; charset=utf-8':'text/html; charset=utf-8',
  'Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',...extra});
 res.end(body);
}
// Chromium emits Origin: null on a navigation POST from a no-referrer
// document. Permit a referrer only to the same origin for this challenge,
// and still require an exact Origin on the code submission.
const challenge=(res,status,message)=>send(res,status,form(message),false,{'Referrer-Policy':'same-origin'});
export function readOwnedSqliteQueue(path){
 const db=new DatabaseSync(path,{readOnly:true,timeout:80});
 try{
  const row=db.prepare(`WITH waiting AS (SELECT attempts FROM match_outbox LIMIT 10001),
   history AS (SELECT 1 FROM match_finals LIMIT 10001)
   SELECT (SELECT count(*) FROM waiting WHERE attempts<3) AS queued,
   (SELECT count(*) FROM waiting WHERE attempts>=3) AS needsReview,
   (SELECT count(*) FROM history) AS settled`).get();
  return row&&[row.queued,row.needsReview,row.settled].every(count)&&row.queued+row.needsReview<=maximum?
   {queued:row.queued,needsReview:row.needsReview,settled:row.settled}:null;
 }finally{db.close();}
}
export function makeOwnedOpsPanel({codeHash,origin,readRooms,readQueue,abortDiagnostics=false,blockDiagnostics=false}){
 if(!hex.test(codeHash)||typeof readRooms!=='function'||typeof readQueue!=='function')throw Error('owned_ops_configuration');
 const signingKey=randomBytes(32);
 let attempts=0,minute=-1,last=null,readAt=-Infinity,inFlight=null;
 const mac=(cookie,value)=>createHmac('sha256',signingKey).update(cookie).update('\0'+value).digest('hex');
 const authorized=(req,staging)=>{
  const raw=tokenCookie(req);
  const match=/^(\d{10}\.[0-9a-f]{32})\.([0-9a-f]{64})$/.exec(raw??'');
  return !!match&&Number(match[1].slice(0,10))>Math.floor(Date.now()/1000)&&eq(match[2],mac(staging,match[1]));
 };
 return async function handle(req,res,url){
  const route=url.pathname,api=route==='/api/ops/status';
  if(!['/ops','/ops/access','/api/ops/status'].includes(route)||req.url!==route)return false;
  const staging=gameCookie(req);
  if(!staging)return false;
  if(route==='/ops/access'&&req.method==='POST'){
   if(req.headers.origin!==origin||!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(req.headers['content-type']??'')){
    challenge(res,403,'Не удалось подтвердить запрос.');return true;
   }
   const current=Math.floor(Date.now()/60000);
   if(minute!==current){minute=current;attempts=0;}
   if(++attempts>8){challenge(res,429,'Слишком много попыток. Попробуй позже.');return true;}
   const parts=[];let total=0;
   for await(const part of req){
    total+=part.length;
    if(total>512){challenge(res,413,'Слишком большой запрос.');return true;}
    parts.push(part);
   }
   const fields=[...new URLSearchParams(Buffer.concat(parts).toString('utf8'))];
   if(fields.length!==1||fields[0][0]!=='code'||fields[0][1].length>64||!eq(sha(fields[0][1]),codeHash)){
    challenge(res,401,'Код не подошёл.');return true;
   }
   const value=String(Math.floor(Date.now()/1000)+ttl)+'.'+randomBytes(16).toString('hex');
   send(res,303,'',false,{'Location':'/ops','Set-Cookie':'snake_ops='+value+'.'+mac(staging,value)+'; Path=/; Max-Age='+ttl+'; HttpOnly; Secure; SameSite=Strict'});
   return true;
  }
  if(req.method!=='GET'||(!api&&route!=='/ops'))return false;
  if(!authorized(req,staging)){
   if(api)send(res,401,'{"error":"operator_access_required"}',true);
   else challenge(res,200,'');
   return true;
  }
  const rooms=readRooms();
  if(!inFlight&&performance.now()-readAt>=1000){
   inFlight=Promise.resolve().then(readQueue).then(value=>{last=value;},()=>{last=null;})
    .finally(()=>{readAt=performance.now();inFlight=null;});
  }
  if(inFlight)await inFlight;
  if(res.destroyed)return true;
  const roomSafe=rooms&&[rooms.active,rooms.preparing,rooms.settling,rooms.unconfirmedStarts].every(count)&&
   ['serving','draining','stopping'].includes(rooms.phase);
  const queueSafe=last&&[last.queued,last.needsReview,last.settled].every(count);
  const aborts=last?.aborts&&[last.aborts.serverRestart,last.aborts.rosterChanged].every(count)?
   {serverRestart:last.aborts.serverRestart,rosterChanged:last.aborts.rosterChanged}:null;
  const blocks=last?.blocks&&[last.blocks.invariantReview,last.blocks.dependencyReview].every(count)&&
   last.blocks.invariantReview+last.blocks.dependencyReview<=maximum?
   {invariantReview:last.blocks.invariantReview,dependencyReview:last.blocks.dependencyReview}:null;
  const value={rooms:roomSafe?{phase:rooms.phase,active:rooms.active,preparing:rooms.preparing,settling:rooms.settling,
   unconfirmedStarts:rooms.unconfirmedStarts}:null,
   queue:queueSafe?{queued:last.queued,needsReview:last.needsReview,settled:last.settled}:null,
   ...(abortDiagnostics?{aborts}:{}),...(blockDiagnostics?{blocks}:{})};
  if(api)send(res,roomSafe&&queueSafe?200:503,JSON.stringify(value),true);
  else send(res,roomSafe&&queueSafe?200:503,page('<p>Только просмотр. <a href="/ops">Обновить</a></p>'+
   '<h2>Матчи</h2><dl><dt>Идут или на отсчёте</dt><dd id="ops-active">'+(value.rooms?.active??'Нет данных')+
   '</dd><dt>Фиксируется итог</dt><dd id="ops-settling">'+(value.rooms?.settling??'Нет данных')+
   '</dd></dl><h2>Награды</h2><dl><dt>В очереди</dt><dd id="ops-queued">'+(value.queue?.queued??'Нет данных')+
   '</dd><dt>Нужно проверить (3+ попытки)</dt><dd id="ops-review">'+(value.queue?.needsReview??'Нет данных')+
   '</dd><dt>Завершённых записей</dt><dd id="ops-settled">'+(value.queue?.settled??'Нет данных')+'</dd></dl>'+
    (blockDiagnostics?'<h2>Заблокированные начисления</h2><dl>'+
      '<dt>Проверка правил начисления</dt><dd id="ops-block-invariant">'+(blocks?.invariantReview??'Нет данных')+
      '</dd><dt>Проверка зависимости</dt><dd id="ops-block-dependency">'+(blocks?.dependencyReview??'Нет данных')+'</dd></dl>':'')+
    (abortDiagnostics?'<h2>Прерванные матчи</h2><p>Начаты за последние 24 часа.</p>'+
      '<dl><dt>Сервер перезапустился</dt><dd id="ops-abort-restart">'+(aborts?.serverRestart??'Нет данных')+
      '</dd><dt>Состав игроков изменился</dt><dd id="ops-abort-roster">'+(aborts?.rosterChanged??'Нет данных')+'</dd></dl>':'')));
  return true;
 };
}
