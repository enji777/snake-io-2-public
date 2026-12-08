import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {createServer} from 'node:https';
import {createServer as createSocket} from 'node:net';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Denied,makeIntentModel} from './intent.mjs';

if(process.argv.length!==3||process.argv[2]!=='--owned-intent-ui-only')throw Error('owned_intent_fixture_flag_required');
const host='127.0.0.1',root=await mkdtemp(join(tmpdir(),'snake-intent-ui-owned-'));
const reserve=createSocket().listen(0,host);
await once(reserve,'listening');const port=reserve.address().port;
await new Promise((resolve,reject)=>reserve.close(error=>error?reject(error):resolve()));
const authority=host+':'+port, origin='https://'+authority;
const keyPath=join(root,'tls.key'),certPath=join(root,'tls.pem');
execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1',
 '-subj','/CN=Disposable intent UI fixture','-addext','subjectAltName=IP:127.0.0.1',
 '-keyout',keyPath,'-out',certPath],{stdio:'ignore',timeout:6000});
const [key,cert]=await Promise.all([readFile(keyPath),readFile(certPath)]);
const models=makeIntentModel({epoch:event=>event==='fixture-a'?12:5});
const digest=value=>createHash('sha256').update(value,'utf8').digest();
const secret=()=>randomBytes(32).toString('hex');
const roleScopes={review:['retry:read'],preview:['retry:prepare'],confirm:['retry:prepare','retry:confirm']};
const codes=Object.fromEntries(Object.keys(roleScopes).map(role=>[role,secret()]));
const checks=Object.entries(codes).map(([role,code])=>({role,hash:digest(code)}));
const sessions=new Map();
const pattern=/^[a-f0-9]{64}$/u;
let attempts=0,minute=-1;
const assets={'/':['text/html; charset=utf-8','index.html'],'/screen.js':['text/javascript; charset=utf-8','screen.js'],
 '/style.css':['text/css; charset=utf-8','style.css']};
const csp="default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";
const answer=(res,status,type,body,extra={})=>{
 res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','Content-Security-Policy':csp,
  'X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',...extra});
 res.end(body);
};
const json=(res,status,body,extra)=>answer(res,status,'application/json; charset=utf-8',JSON.stringify(body),extra);
const denied=(status,reason)=>{throw new Denied(status,reason);};
const sameRequest=req=>{
 const h=req.headers,s=req.socket,d=req.headersDistinct;
 return s.encrypted===true&&s.remoteAddress===host&&s.localAddress===host&&s.localPort===port&&
  h.host===authority&&d.host?.length===1&&(d.origin?.length??0)<2&&(d['sec-fetch-site']?.length??0)<2&&
  (h.origin===undefined||h.origin===origin)&&[undefined,'same-origin','none'].includes(h['sec-fetch-site'])&&
  !Object.keys(h).some(n=>n==='via'||n==='forwarded'||n==='x-real-ip'||n.startsWith('x-forwarded-'));
};
const body=async req=>{
 if(req.headersDistinct['content-type']?.length!==1||req.headers['content-type']!=='application/json')denied(415,'fixture_json_required');
 let size=0;const chunks=[];
 for await(const part of req){
  size+=part.length;if(size>512)denied(413,'fixture_body_limit');chunks.push(part);
 }
 let v;try{v=JSON.parse(Buffer.concat(chunks).toString());}catch{denied(400,'fixture_json_invalid');}
 if(!v||Object.getPrototypeOf(v)!==Object.prototype)denied(400,'fixture_json_invalid');
 return v;
};
function auth(req){
 if((req.headersDistinct.cookie?.length??0)>1)return null;
 const matches=String(req.headers.cookie??'').split(';').map(x=>x.trim()).filter(x=>x.startsWith('snake_intent_mock='));
 if(matches.length!==1)return null;
 const token=matches[0].slice('snake_intent_mock='.length);
 if(!pattern.test(token))return null;
 const found=sessions.get(digest(token).toString('hex'));
 return found&&found.expiresAt>Date.now()?found:null;
}
const app=createServer({key,cert,minVersion:'TLSv1.2',requestTimeout:5000,headersTimeout:3000,maxHeaderSize:4096},async(req,res)=>{
 try{
  if(!sameRequest(req))return json(res,403,{error:'fixture_origin_rejected'});
  const method=req.method,target=req.url,authorization=auth(req);
  if(method==='POST'&&req.headers.origin!==origin)return json(res,403,{error:'fixture_origin_rejected'});
  if(method==='POST'&&target==='/fixture/session'){
   const at=Math.floor(Date.now()/60000);
   if(at!==minute){minute=at;attempts=0;}
   if(++attempts>32)denied(429,'fixture_login_limit');
   const input=await body(req);
   if(Object.keys(input).length!==1||typeof input.code!=='string'||!pattern.test(input.code))denied(401,'fixture_code_rejected');
   const hash=digest(input.code),entry=checks.find(x=>timingSafeEqual(x.hash,hash));
   if(!entry)denied(401,'fixture_code_rejected');
   for(const [id,value] of sessions)if(value.expiresAt<=Date.now())sessions.delete(id);
   if(sessions.size>=64)denied(429,'fixture_session_limit');
   const token=secret(),id=digest(token).toString('hex'),scopes=new Set(roleScopes[entry.role]);
   // Re-authenticating replaces any same-browser mock session and its authority.
   if(authorization)sessions.delete(authorization.id);
   sessions.set(id,{id,scopes,expiresAt:Date.now()+120000});
   return json(res,200,{scopes:[...scopes]},{'Set-Cookie':'snake_intent_mock='+token+'; Path=/; Max-Age=120; HttpOnly; Secure; SameSite=Strict'});
  }
  if(method==='GET'&&target==='/fixture/operator'){
   if(!authorization)denied(401,'operator_login_required');
   return json(res,200,{scopes:[...authorization.scopes]});
  }
  if(method==='POST'&&(target==='/fixture/intent'||target==='/fixture/confirm')){
   const input=await body(req), current=auth(req); // Body read can yield to reauth/expiry.
   return target==='/fixture/intent'?json(res,201,models.prepare(current,input)):json(res,200,models.confirm(current,input));
  }
  if(method==='GET'&&target.startsWith('/fixture/acceptance?')){
   const match=/^\/fixture\/acceptance\?event=(fixture-[ab])&generation=([1-9][0-9]{0,3})$/u.exec(target);
   if(!match)denied(400,'unknown_fixture_tuple');
   return json(res,200,models.lookup(authorization,{event:match[1],generation:Number(match[2])}));
  }
  if(method==='GET'&&target==='/favicon.ico')return answer(res,204,'text/plain','');
  if(method==='GET'&&Object.hasOwn(assets,target)){
   const [type,file]=assets[target];return answer(res,200,type,await readFile(new URL(file,import.meta.url)));
  }
  return json(res,404,{error:'fixture_route_not_found'});
 }catch(error){
  if(error instanceof Denied)return json(res,error.status,{error:error.message});
  return json(res,500,{error:'fixture_internal_error'});
 }
});
app.listen(port,host);await once(app,'listening');
process.once('SIGTERM',()=>{
 app.closeAllConnections();app.close(()=>void rm(root,{force:true,recursive:true}).catch(()=>{process.exitCode=1;}));
});
console.log(JSON.stringify({origin,codes}));
