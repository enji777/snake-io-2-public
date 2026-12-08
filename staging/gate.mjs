import {createHash,createHmac,timingSafeEqual} from 'node:crypto';

export const digest=code=>createHash('sha256').update(code).digest('hex');
const cookieName='snake_staging';
const validRoom=/^[A-HJ-NP-Z2-9]{6}$/;
function equal(a,b){
  const aa=Buffer.from(a),bb=Buffer.from(b);
  return aa.length===bb.length&&timingSafeEqual(aa,bb);
}
const login=(room,message)=>`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Вход на тест Змейка.io</title><style>:root{color-scheme:dark}body{background:#122018;color:#ebfae8;font:1rem system-ui;max-width:29rem;margin:14vh auto;padding:0 1.3rem}input,button{box-sizing:border-box;width:100%;margin:.5rem 0 1rem;padding:.75rem;font:inherit;border:1px solid #60946b;border-radius:.5rem}button{background:#b4ed94;color:#0f1b11;font-weight:bold}p{line-height:1.55}</style><main><h1>Змейка.io 2.0</h1><p>Закрытый тест онлайн-комнат. Введи тестовый код.</p><form method="post" action="/access"><input type="hidden" name="room" value="${room}"><label for="code">Код доступа</label><input id="code" name="code" type="password" maxlength="64" required autocomplete="off"><button type="submit">Войти в игру</button></form><p role="status">${message}</p></main></html>`;

export function makeStagingGate({codeHash,secure=true,now=Date.now,wideTraining=false,markOwnedRequests=false}={}){
  if(typeof codeHash!=='string'||!/^[0-9a-f]{64}$/.test(codeHash))throw Error('Missing valid STAGING_CODE_SHA256');
  const sign=t=>createHmac('sha256',Buffer.from(codeHash,'hex')).update('snake-staging-cookie-v1:'+t).digest('hex');
  // Only the existing code gate may mark a specific authenticated request.
  // No request header, account session, or public health check can mark it.
  const wideRequests=wideTraining===true?new WeakSet():null;
  const ownedRequests=markOwnedRequests===true?new WeakSet():null;
  let minute=0,attempts=0;
  const auth=req=>{
    const token=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='))?.slice(cookieName.length+1);
    const m=/^(\d{10})\.([0-9a-f]{64})$/.exec(token||'');
    return !!(m&&Number(m[1])>Math.floor(now()/1000)&&equal(m[2],sign(m[1])));
  };
  const requestGate=async(req,res,url)=>{
    res.setHeader('X-Robots-Tag','noindex, nofollow');
    if(req.method==='GET'&&url.pathname==='/health')return false;
    const show=(status,room='',message='')=>{
      res.writeHead(status,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",'Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff'});
      res.end(login(room,message));return true;
    };
    if(url.pathname==='/access'&&req.method==='POST'){
      const m=Math.floor(now()/60000);if(m!==minute){minute=m;attempts=0;}
      if(attempts>=30)return show(429,'','Слишком много попыток. Попробуй через минуту.');
      if(!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded'))return show(415);
      let body='';
      for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>1024){return show(413)}}
      const form=new URLSearchParams(body);
      const rawRoom=form.get('room')||'';
      const room=validRoom.test(rawRoom)?rawRoom:'';
      if(!equal(digest((form.get('code')||'').trim()),codeHash)){
        attempts++;return show(401,room,'Код не подошёл.');
      }
      const exp=String(Math.floor(now()/1000)+7*86400);
      res.writeHead(303,{'Set-Cookie':`${cookieName}=${exp}.${sign(exp)}; Path=/; Max-Age=604800; HttpOnly; SameSite=Strict${secure?'; Secure':''}`,'Location':room?'/?room='+room:'/','Cache-Control':'no-store'});
      res.end();return true;
    }
    if(!auth(req)){
      const rawRoom=url.searchParams.get('room')||'';
      if(url.pathname==='/'||url.pathname==='/online'||url.pathname==='/online/')return show(200,validRoom.test(rawRoom)?rawRoom:'');
      res.writeHead(401,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end('{"error":"staging_access_required"}');return true;
    }
    wideRequests?.add(req);ownedRequests?.add(req);
    return false;
  };
  const stagedWideTrainingRequest=wideRequests?req=>wideRequests.has(req):null;
  return {requestGate,stagedWideTrainingRequest,ownedStageRequest:ownedRequests?req=>ownedRequests.has(req):null};
}
