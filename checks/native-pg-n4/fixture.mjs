// Adapted from the earlier N4 relay; only private disposable native PG/HTTPS.
import {createHash,randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdir,mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer as createHttpsServer,request} from 'node:https';
import {createServer as reserveSocket} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {performance} from 'node:perf_hooks';
import {openOwnedPostgresStagingLab} from '../../staging/persistent-lab.mjs';
import {digest} from '../../staging/gate.mjs';

const requirePg=createRequire(new URL('../../accounts/postgres-lab/package.json',import.meta.url));
const {Client}=requirePg('pg');
const {default:EmbeddedPostgres}=await import(new URL('../../accounts/postgres-lab/node_modules/embedded-postgres/dist/index.js',import.meta.url));
const HOST='127.0.0.1';
const hex=()=>randomBytes(24).toString('hex');
const reserve=async()=>{
 const s=reserveSocket().listen(0,HOST);
 await once(s,'listening');const port=s.address().port;
 await new Promise((ok,no)=>s.close(error=>error?no(error):ok()));return port;
};
const listen=async(s,port=0)=>{
 s.listen(port,HOST);await once(s,'listening');return s.address().port;
};
const root=await mkdtemp(join(tmpdir(),'snake-stage-pg-owned-'));
const code=hex(),controlKey=hex(),ownerPassword=hex(),password=hex(),database='snake_lab_owned_'+randomBytes(6).toString('hex');
let db,embedded,lab,relay,started=false,lost=false,closing,relayOrigin;
async function closeRelay(){
 if(!relay?.listening)return;
 const stopped=new Promise((ok,no)=>relay.close(err=>err?no(err):ok()));
 relay.closeAllConnections();await stopped;
}
const cleanup=()=>closing??=(async()=>{
 try{await closeRelay();}
 finally{
  try{if(lab)await lab.stop();}
  finally{
   try{if(db)await db.end();}
   finally{if(started)await embedded.stop();await rm(root,{force:true,recursive:true});}
  }
 }
})();
const terminate=()=>{process.stdin.pause();void cleanup().catch(()=>{process.exitCode=1;});};
process.once('SIGTERM',terminate);
process.once('SIGINT',terminate);

const states=new Map(['a','b'].map(key=>[key,{pairs:new Set(),attempts:[],joins:0,apiDrops:0,retry503:0,
 apiDown:false,retryDown:false,frozen:null,initialPath:null,initialBearer:null,finalFingerprint:null}]));
const hop=new Set(['connection','keep-alive','transfer-encoding','upgrade','trailer','proxy-authenticate',
 'proxy-authorization','te','x-qa-browser','x-qa-control','forwarded','via','x-real-ip']);
const bare=o=>Object.fromEntries(Object.entries(o).filter(([k])=>!hop.has(k)&&!k.startsWith('x-forwarded-')));
const time=()=>Math.round(performance.now());
function json(res,code,body){
 res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(body));
}
function fixtureControl(req,res,parts){
 if(req.method!=='GET'||req.headers['x-qa-control']!==controlKey)return json(res,404,{error:'route_not_found'});
 const [,label,action]=parts,s=states.get(label);
 if(action==='freeze'){
  const active=[...s.pairs].filter(p=>!p.held&&p.snapshots>0&&!p.res.destroyed);
  if(active.length!==1)return json(res,409,{error:'expected_one_live_stream',active:active.length});
  const p=active[0];p.held=true;p.freezeAt=time();s.frozen=p;
 }
 if(action==='api-down')s.apiDown=true;
 if(action==='api-up')s.apiDown=false;
 if(action==='retry-down')s.retryDown=true;
 if(action==='retry-up')s.retryDown=false;
 const f=s.frozen;
 return json(res,200,{attempts:s.attempts,joins:s.joins,apiDrops:s.apiDrops,retry503:s.retry503,
  openStreams:s.pairs.size,finalFingerprint:s.finalFingerprint,
  frozen:f?{freezeAt:f.freezeAt,lastForwardedAt:f.lastForwardedAt,lastPhase:f.lastPhase,upstreamClosedAt:f.upstreamClosedAt,
   downstreamClosedAt:f.downstreamClosedAt,heldBytes:f.heldBytes}:null});
}
function relayGame({port,origin,cert},req,res){
 if(req.socket.remoteAddress!==HOST||req.headers.host!==new URL(relayOrigin).host)
  return json(res,404,{error:'local_fixture_only'});
 const path=new URL(req.url,relayOrigin).pathname;
 const ctl=/^\/__qa\/([ab])\/(status|freeze|api-down|api-up|retry-down|retry-up)$/.exec(path);
 if(ctl)return fixtureControl(req,res,ctl);
 const s=states.get(req.headers['x-qa-browser']);
 if(!s)return json(res,404,{error:'local_fixture_only'});
 const stream=req.method==='GET'&&/^\/room\/[A-HJ-NP-Z2-9]{6}\/stream$/.test(path);
 const gameApi=path==='/health'||path==='/room'||path.startsWith('/room/')||path.startsWith('/api/account/');
 if(req.method==='POST'&&path==='/room')s.joins++;
 if(stream){
  s.initialPath??=path;
  s.initialBearer??=req.headers.authorization;
  const attempt={t:time(),mode:s.retryDown?'503':'relay',
   samePath:path===s.initialPath,sameBearer:typeof s.initialBearer==='string'&&req.headers.authorization===s.initialBearer};
  if(s.attempts.length<40)s.attempts.push(attempt);
  if(s.retryDown){s.retry503++;return json(res,503,{error:'qa_stream_unavailable'});}
 }
 if(gameApi&&!stream&&s.apiDown){s.apiDrops++;res.destroy();return;}
 let p;
 if(stream){
  p={res,held:false,snapshots:0,heldBytes:0,tail:'',lastForwardedAt:null,lastPhase:null,
   upstreamClosedAt:null,downstreamClosedAt:null};
  s.pairs.add(p);
 }
 const headers={...bare(req.headers),host:HOST+':'+port};
 if(headers.origin===relayOrigin)headers.origin=origin;
 if(typeof headers.referer==='string'&&headers.referer.startsWith(relayOrigin+'/'))
  headers.referer=origin+headers.referer.slice(relayOrigin.length);
 const reqUp=request({hostname:HOST,port,path:req.url,method:req.method,headers,agent:false,ca:cert},up=>{
  if(res.destroyed){up.destroy();return;}
  res.writeHead(up.statusCode,bare(up.headers));
  if(!p||up.statusCode!==200){up.pipe(res);return;}
  res.flushHeaders();
  up.on('data',chunk=>{
   if(p.held){p.heldBytes+=chunk.length;return;}
   if(res.destroyed)return;
   p.tail+=chunk.toString('utf8');
   for(;;){
    const separator=p.tail.indexOf('\n\n');if(separator<0)break;
    const event=p.tail.slice(0,separator);p.tail=p.tail.slice(separator+2);
    const prefix='event: snapshot\ndata: ';
    if(event.startsWith(prefix)){
     p.snapshots++;p.lastForwardedAt=time();
     try{
      const data=JSON.parse(event.slice(prefix.length));
      p.lastPhase=data.round?.phase??null;
      if(p.lastPhase==='finished')s.finalFingerprint=createHash('sha256').update(JSON.stringify(data.round)).digest('hex');
     }catch{res.destroy();up.destroy();return;}
    }
   }
   if(p.tail.length>65536){res.destroy();up.destroy();return;}
   if(!res.write(chunk)){up.pause();res.once('drain',()=>up.resume());}
  });
  const eof=()=>{
   p.upstreamClosedAt??=time();
   // This is the intended N4 fault. Even the real app closing its upstream
   // SSE for missing heartbeats never closes this browser-facing response.
   if(!p.held&&!res.destroyed&&!res.writableEnded)res.end();
  };
  up.on('aborted',eof);up.on('end',eof);up.on('close',eof);up.on('error',eof);
 });
 reqUp.on('error',()=>{
  if(p?.held){p.upstreamClosedAt??=time();return;}
  if(res.destroyed||res.writableEnded)return;
  if(res.headersSent)res.end();else json(res,502,{error:'qa_upstream_closed'});
 });
 res.on('close',()=>{
  if(p){p.downstreamClosedAt=time();s.pairs.delete(p);}
  reqUp.destroy();
 });
 req.on('error',()=>reqUp.destroy());
 req.pipe(reqUp);
}

try{
 const certs=join(root,'tls');await mkdir(certs,{mode:0o700});
 const keyPath=join(certs,'key.pem'),certPath=join(certs,'cert.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1',
  '-subj','/CN=Disposable N4 loopback fixture','-addext','subjectAltName=IP:127.0.0.1',
  '-keyout',keyPath,'-out',certPath],{stdio:'ignore',timeout:6000});
 const [key,cert]=await Promise.all([readFile(keyPath),readFile(certPath)]);
 const port=await reserve(),pgPort=await reserve(),origin='https://'+HOST+':'+port;
 embedded=new EmbeddedPostgres({databaseDir:join(root,'db'),user:'snakeqa',password:ownerPassword,port:pgPort,
  persistent:true,authMethod:'scram-sha-256',initdbFlags:['--locale=C','--encoding=UTF8'],
  postgresFlags:['-c','listen_addresses='+HOST,'-c','unix_socket_directories=','-c','fsync=on','-c','synchronous_commit=on'],onLog:()=>{}});
 await embedded.initialise();await embedded.start();started=true;
 await embedded.createDatabase(database);
 db=new Client({user:'snakeqa',password:ownerPassword,port:pgPort,database,host:HOST,ssl:false,
  connectionTimeoutMillis:3000,statement_timeout:5000});
 db.on('error',()=>{});
 await db.connect();
 const apply=async files=>{
  for(const name of files)await db.query(await readFile(new URL('../../accounts/postgres-lab/'+name,import.meta.url),'utf8'));
 };
 await apply(['schema.sql','account-schema.sql']);
 await db.query("CREATE ROLE snake_runtime LOGIN NOINHERIT PASSWORD '"+password+"'");
 await apply(['runtime-grants.sql','lifecycle-v1.sql']);
 lab=await openOwnedPostgresStagingLab({owned:{root,postmaster:embedded.process,port:pgPort,database,password},
  codeHash:digest(code),publicOrigin:origin,tls:{key,cert},roundOptions:{seconds:25,countdown:.36},onAuthorityLost:()=>{lost=true;}});
 await listen(lab,port);
 relay=createHttpsServer({key,cert,minVersion:'TLSv1.2'},(req,res)=>relayGame({port,origin,cert},req,res));
 relayOrigin='https://'+HOST+':'+await listen(relay);

 let auditStarted=false;
 process.stdin.once('data',()=>{
  auditStarted=true;process.stdin.pause();
  void (async()=>{
   try{
    if(lost)throw Error('n4_fixture_authority_lost');
    const {rows:[result]}=await db.query(`SELECT
       (SELECT array_agg(balance ORDER BY id) FROM snake_lab.players) AS balances,
       (SELECT count(*)::int FROM snake_lab.match_ledger WHERE coins=10) AS ledger,
       (SELECT count(*)::int FROM snake_lab.match_receipts) AS receipts,
       (SELECT count(*)::int FROM snake_lab.match_receipts WHERE settled_at IS NOT NULL) AS settled`);
    console.log(JSON.stringify(result));
   }finally{await cleanup();}
  })().catch(error=>{console.error(error.code??'n4_fixture_audit_failed');process.exitCode=1;});
 });
 process.stdin.once('end',()=>{if(!auditStarted)void cleanup().catch(()=>{process.exitCode=1;});});
 // The runner consumes this private control packet in a pipe, never prints it.
 console.log(JSON.stringify({origin:relayOrigin,accessCode:code,controlKey,certPath}));
}catch(error){await cleanup();console.error(error.code??'n4_fixture_startup_failed');process.exitCode=1;}
