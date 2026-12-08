import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,rm,writeFile,chmod} from 'node:fs/promises';
import {createServer} from 'node:net';
import {request as httpRequest} from 'node:http';
import {createServer as createHttpsServer, request as httpsRequest} from 'node:https';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import {COMPACT_SNAPSHOT_V3,decodeSnapshot} from '../../online/public/snapshot-wire-v3.js';

const tlsServerName='snake-pg-fixture.test';
const alea=()=>randomBytes(24).toString('hex');
const schemaFiles=['schema.sql','account-schema.sql','runtime-grants.sql','lifecycle-v1.sql',
 'password-kdf-v1.sql','session-epoch-v1.sql','account-economy-fence-v1.sql'];

async function unusedLoopbackPort(){
 const listener=createServer();
 listener.listen(0,'127.0.0.1');
 await once(listener,'listening');
 const {port}=listener.address();
 await new Promise((ok,no)=>listener.close(error=>error?no(error):ok()));
 return port;
}

async function nativeTlsFixture(t){
 const directory=await mkdtemp(join(tmpdir(),'snake-pg-cli-native-tls-'));
 let engine,owner,started=false;
 t.after(async()=>{
  try{try{if(owner)await owner.end();}finally{if(started)await engine.stop();}}
  finally{await rm(directory,{recursive:true,force:true});}
 });
 const openssl=args=>{
  const result=spawnSync('openssl',args,{cwd:directory,stdio:'ignore',timeout:8000});
  assert.equal(result.status,0,'synthetic TLS certificate generation failed');
 };
 for(const name of ['issuer']){
  openssl(['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1',
   '-subj','/CN=Snake test CA','-addext','basicConstraints=critical,CA:TRUE',
   '-keyout',name+'.key','-out',name+'.pem']);
 }
 openssl(['req','-new','-newkey','rsa:2048','-nodes','-subj','/CN='+tlsServerName,
  '-keyout','server.key','-out','server.csr']);
 await chmod(join(directory,'server.key'),0o600);
 await writeFile(join(directory,'leaf.ext'),[
  'subjectAltName=DNS:'+tlsServerName+',IP:127.0.0.1','extendedKeyUsage=serverAuth','basicConstraints=critical,CA:FALSE'
 ].join('\n'));
 openssl(['x509','-req','-in','server.csr','-CA','issuer.pem','-CAkey','issuer.key',
  '-CAcreateserial','-out','server.pem','-days','1','-sha256','-extfile','leaf.ext']);
 const port=await unusedLoopbackPort(),password=alea();
 engine=new EmbeddedPostgres({databaseDir:join(directory,'database'),
  user:'snakeqa',password:alea(),port,persistent:true,authMethod:'scram-sha-256',
  initdbFlags:['--locale=C','--encoding=UTF8'],
  postgresFlags:['-c','listen_addresses=127.0.0.1','-c','unix_socket_directories=',
   '-c','fsync=on','-c','synchronous_commit=on',
   '-c','ssl=on','-c','ssl_min_protocol_version=TLSv1.2',
   '-c','ssl_cert_file='+join(directory,'server.pem'),'-c','ssl_key_file='+join(directory,'server.key')],
  onLog:()=>{},onError:()=>{}
 });
 await engine.initialise();
 await engine.start();started=true;
 owner=engine.getPgClient('postgres','127.0.0.1');
 await owner.connect();
 await owner.query("SET statement_timeout='5s'");
 // Fixture password is fixed-length hex. No real credentials or rows.
 await owner.query("CREATE ROLE snake_runtime LOGIN NOINHERIT PASSWORD '"+password+"'");
 for(const path of schemaFiles)await owner.query(await readFile(new URL('./'+path,import.meta.url),'utf8'));
 return {owner,options:{endpointHost:'127.0.0.1',port,tlsServerName,database:'postgres',password,
  caPem:await readFile(join(directory,'issuer.pem'),'utf8'),accountEconomyProfile:'demo-v1'},
  https:{key:await readFile(join(directory,'server.key')),cert:await readFile(join(directory,'server.pem'))}};
}

const cli=fileURLToPath(new URL('../../staging/closed-postgres.mjs',import.meta.url));
function startChild(options,origin,port,gateCode,overrides={}){
 const child=spawn(process.execPath,[cli],{
  env:{PATH:process.env.PATH,SNAKE_ACCOUNT_STORAGE:'postgres',
   SNAKE_PG_HOST:options.endpointHost,SNAKE_PG_PORT:String(options.port),
   SNAKE_PG_TLS_NAME:options.tlsServerName,SNAKE_PG_DATABASE:options.database,
   SNAKE_PG_PASSWORD:options.password,SNAKE_PG_CA_PEM:options.caPem,
   SNAKE_ACCOUNT_PROFILE:options.accountEconomyProfile,SNAKE_PUBLIC_ORIGIN:origin,
   STAGING_CODE_SHA256:createHash('sha256').update(gateCode).digest('hex'),
   PORT:String(port),...overrides},
  stdio:['ignore','pipe','pipe'],
 });
 let out='',err='';
 child.stdout.on('data',chunk=>{out+=chunk.toString();});
 child.stderr.on('data',chunk=>{err+=chunk.toString();});
 const rawClosed=once(child,'close');
 // Register the rejection handler early, before assertions unrelated to this child.
 void rawClosed.catch(()=>{});
 const exited=async()=>{
  const deadline=new AbortController();
  try{
   return await Promise.race([rawClosed,delay(6500,null,{signal:deadline.signal}).then(()=>{throw Error('fixture_cli_exit_timeout');})]);
  }finally{deadline.abort();}
 };
 const count=value=>out.split('\n').filter(line=>line===value).length;
 const waitForLine=async(line,ms)=>{
  const deadline=performance.now()+ms;
  while(performance.now()<deadline){
   if(count(line)>0)return;
   if(child.exitCode!==null||child.signalCode!==null)break;
   await delay(20);
  }
  assert.fail('CLI did not announce '+line);
 };
 return {
  ready:()=>waitForLine('closed_postgres_ready',5000),
  draining:()=>child.kill('SIGUSR2'),
  maintained:()=>waitForLine('closed_postgres_maintenance_started',3000),
  drained:()=>waitForLine('closed_postgres_drained',9000),
  count,exited,
  announced:()=>/^closed_postgres_ready\s*$/m.test(out),
  stopping:()=>child.kill('SIGTERM'),
  force:async()=>{
   if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');
   await exited().catch(()=>{});
  },
  noCredentials:()=>!out.includes(options.password)&&!err.includes(options.password)&&
    !out.includes('-----BEGIN CERTIFICATE-----')&&!err.includes('-----BEGIN CERTIFICATE-----'),
 };
}


function checkTarget(options,overrides={}){
 const run=spawnSync(process.execPath,[cli,'--check-postgres'],{
  env:{PATH:process.env.PATH,SNAKE_ACCOUNT_STORAGE:'postgres',
   SNAKE_PG_HOST:options.endpointHost,SNAKE_PG_PORT:String(options.port),
   SNAKE_PG_TLS_NAME:options.tlsServerName,SNAKE_PG_DATABASE:options.database,
   SNAKE_PG_PASSWORD:options.password,SNAKE_PG_CA_PEM:options.caPem,
   SNAKE_ACCOUNT_PROFILE:options.accountEconomyProfile,...overrides},
  encoding:'utf8',timeout:8500,maxBuffer:16384,stdio:['ignore','pipe','pipe']
 });
 // Never put unexpected subprocess material into the test report.
 assert.equal(Boolean(run.error),false,'read-only check did not exit within its local time/output budget');
 assert.equal(run.signal,null,'read-only check was terminated');
 assert.ok(![run.stdout,run.stderr].some(text=>text.includes(options.password)||
   text.includes('-----BEGIN CERTIFICATE-----')),'read-only check exposed a credential');
 return run;
}

test('closed PostgreSQL target check is read-only and non-listening while a native owner is live',
 {timeout:25000},async t=>{
  const fixture=await nativeTlsFixture(t),{options,owner}=fixture;
  const backendPort=await unusedLoopbackPort();
  const {origin,call}=await reverseProxy(t,fixture,backendPort);
  const gateCode='only-synthetic-pg-check-fixture';
  const live=startChild(options,origin,backendPort,gateCode);
  try{
   await live.ready();
   assert.equal((await call('/health')).status,200);
   assert.equal((await call('/deployment-ready')).status,200);
   const entered=await call('/access',{body:new URLSearchParams({code:gateCode})});
   assert.equal(entered.status,303);
   const gate=secureCookie(entered);
   const created=await call('/api/account/register',{
    body:{username:'HostedReadOnlyFixture',password:'only-synthetic-pg-check-account-246'},cookie:gate
   });
   assert.equal(created.status,201);
   const walletCookie=gate+'; '+secureCookie(created);
   const walletBefore=await call('/api/account/me',{cookie:walletCookie});
   assert.equal(walletBefore.status,200);
   assert.equal(JSON.parse(walletBefore.content).balance,100);

   const snapshot=async()=> (await owner.query(`SELECT a.epoch,a.backend_pid,a.xmin::text AS authority_xmin,
    EXISTS(SELECT 1 FROM pg_catalog.pg_locks p JOIN pg_catalog.pg_database d ON d.oid=p.database
     WHERE d.datname=current_database() AND p.pid=a.backend_pid AND p.locktype='advisory'
       AND p.classid=1511419 AND p.objid=2705991 AND p.objsubid=2
       AND p.mode='ExclusiveLock' AND p.granted) AS authority_held,
    (SELECT count(*)::int FROM snake_lab.players) AS profiles,
    (SELECT count(*)::int FROM snake_lab.match_lifecycle_v1) AS matches,
    (SELECT count(*)::int FROM snake_lab.match_receipts) AS receipts,
    (SELECT count(*)::int FROM snake_lab.match_ledger) AS awarded,
    (SELECT count(*)::int FROM snake_lab.account_event) AS account_events
    FROM snake_lab.simulation_authority_v1 a`)).rows[0];
   const before=await snapshot();
   assert.equal(before.authority_held,true);
   assert.equal(before.profiles,1);
   assert.equal(before.matches,0);
   assert.equal(before.receipts,0);
   assert.equal(before.awarded,0);

   // First run omits all HTTP configuration. Second run names the port
   // already occupied by the live owner to exclude an accidental listen.
   for(const env of [{},{PORT:String(backendPort)}]){
    const checked=checkTarget(options,env);
    assert.equal(checked.status,0);
    assert.ok(checked.stdout==='closed_postgres_target_checked\n'&&checked.stderr==='',
     'check must announce only its fixed read-only success token');
    assert.deepEqual(await snapshot(),before,'native authority or records changed during target check');
   }
   for(const [env,code] of [
    [{SNAKE_PG_TLS_NAME:'wrong-pg-fixture.test'},'postgres_transport_unverified'],
    [{SNAKE_ACCOUNT_PROFILE:'public-v1'},'postgres_target_preflight_failed']
   ]){
    const denied=checkTarget(options,env);
    assert.equal(denied.status,1);
    assert.ok(denied.stdout===''&&denied.stderr===code+'\n','check leaked output or returned unexpected failure token');
    assert.deepEqual(await snapshot(),before,'failed check changed the native owner or records');
   }
   assert.equal((await call('/health')).status,200);
   assert.equal((await call('/deployment-ready')).status,200);
   const walletAfter=await call('/api/account/me',{cookie:walletCookie});
   assert.equal(walletAfter.status,200);
   assert.deepEqual(JSON.parse(walletAfter.content),JSON.parse(walletBefore.content));
   assert.equal(live.stopping(),true);
   assert.deepEqual(await live.exited(),[0,null]);
   assert.equal(live.noCredentials(),true);
  }finally{await live.force();}
 });

async function reverseProxy(t,fixture,backendPort){
 const server=createHttpsServer({...fixture.https,minVersion:'TLSv1.2'},(req,res)=>{
  const target=httpRequest({hostname:'127.0.0.1',port:backendPort,method:req.method,
   path:req.url,headers:req.headers,agent:false,timeout:6000},incoming=>{
   res.writeHead(incoming.statusCode,incoming.headers);
   incoming.pipe(res);
  });
  target.on('timeout',()=>target.destroy());
  target.on('error',()=>{
   if(!res.headersSent)res.writeHead(502);
   res.end();
  });
  res.once('close',()=>target.destroy());
  req.pipe(target);
 });
 server.listen(0,'127.0.0.1');
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
 await once(server,'listening');
 const port=server.address().port,origin='https://127.0.0.1:'+port;
 const call=(path,{body,cookie,host,token,wire}={})=>new Promise((resolve,reject)=>{
  const form=body instanceof URLSearchParams;
  const data=body===undefined?undefined:form?body.toString():JSON.stringify(body);
  const headers={origin,...(cookie?{cookie}:{}),...(host?{host}:{}),...(token?{authorization:'Bearer '+token}:{}),...(wire?{'x-snake-snapshot':wire}:{}),
   ...(data!==undefined?{'content-type':form?'application/x-www-form-urlencoded':'application/json',
    'content-length':Buffer.byteLength(data)}:{})};
  const request=httpsRequest({hostname:'127.0.0.1',port,path,method:data===undefined?'GET':'POST',
   ca:fixture.options.caPem,servername:tlsServerName,rejectUnauthorized:true,agent:false,headers,timeout:6000},res=>{
   let content='';
   res.on('data',chunk=>{content+=chunk.toString();});
   res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,content}));
   res.on('error',reject);
  });
  request.on('timeout',()=>request.destroy(Error('fixture_request_timeout')));
  request.on('error',reject);
  request.end(data);
 });
 const watch=async(seat,cookie,wire)=>{
  const headers={origin,cookie,authorization:'Bearer '+seat.token,...(wire?{'x-snake-snapshot':wire}:{})};
  const signal=AbortSignal.timeout(10500);
  const request=httpsRequest({hostname:'127.0.0.1',port,path:'/room/'+seat.room+'/stream',
   ca:fixture.options.caPem,servername:tlsServerName,rejectUnauthorized:true,agent:false,signal,headers});
  const responsePromise=once(request,'response');
  // Keep the response iterator responsible for late close/errors.
  request.on('error',()=>{});
  request.end();
  const [response]=await responsePromise;
  if(response.statusCode!==200){response.resume();assert.fail('expected a live SSE seat');}
  assert.equal(response.headers['cache-control'],'no-store, no-transform');
  assert.equal(response.headers['x-accel-buffering'],'no');
  const reader=response[Symbol.asyncIterator](), decoder=new TextDecoder();
  let q='';
  const active=new Map();
  const phase=async want=>{
   for(;;){
    const i=q.indexOf('\n\n');
    if(i<0){const {value,done}=await reader.next();assert.equal(done,false);q+=decoder.decode(value,{stream:true});continue;}
    const event=q.slice(0,i);q=q.slice(i+2);
    if(event.startsWith('event: heartbeat')){
     const body=JSON.parse(event.split('\ndata: ')[1]);
     const r=await call('/room/'+seat.room+'/heartbeat',{body,cookie,token:seat.token});
     assert.equal(r.status,200);continue;
    }
    if(!event.startsWith('event: snapshot'))continue;
    const raw=event.split('\ndata: ')[1],source=JSON.parse(raw);
    const packet=decodeSnapshot(source),packed=source.wire===COMPACT_SNAPSHOT_V3;
    if(packet.round?.phase==='active')active.set(packet.tick,{packet,packed,bytes:Buffer.byteLength(raw)});
    if(packet.round?.phase===want)return {packet,packed};
   }
  };
  return {phase,active,close:()=>request.destroy()};
 };
 return {origin,call,watch};
}

function secureCookie(response){
 const cookies=response.headers['set-cookie'];
 assert.equal(cookies?.length,1);
 assert.ok(cookies[0].includes('Secure')&&cookies[0].includes('HttpOnly')&&cookies[0].includes('SameSite=Strict'));
 return cookies[0].split(';')[0];
}

test('closed PostgreSQL CLI freezes account writes but still settles an opt-in compact and ordinary round across handoff',
 {timeout:30000},async t=>{
  const fixture=await nativeTlsFixture(t);
  const {options,owner}=fixture;
  const backendPort=await unusedLoopbackPort();
  const contenderPort=await unusedLoopbackPort();
  assert.notEqual(backendPort,contenderPort);
  const {origin,call,watch}=await reverseProxy(t,fixture,backendPort);
  const gateCode='synthetic-closed-postgres-cli-gate';
  const account={username:'HostedLaunchFixture',password:'only-synthetic-account-239'};
  const shopper={username:'HostedMaintenanceShopper',password:'synthetic-shopper-password-503'};
  const uncreated={username:'HostedMaintenanceBlocked',password:'synthetic-blocked-password-503'};
  const blockedPurchase={itemId:'mint',requestId:'hosted-cli-maintenance-shopper-001'};
  const children=[],streams=[];
  const child=(port,overrides)=>{
   const running=startChild(options,origin,port,gateCode,overrides);
   children.push(running);
   return running;
  };
  const lookup=async()=> (await owner.query(`SELECT a.epoch,
   (SELECT ssl FROM pg_catalog.pg_stat_ssl WHERE pid=a.backend_pid) AS encrypted
   FROM snake_lab.simulation_authority_v1 a`)).rows[0];
  const auth=async(action,status,gate,credentials=account)=>{
   const response=await call('/api/account/'+action,{body:credentials,cookie:gate});
   assert.equal(response.status,status);
   return gate+'; '+secureCookie(response);
  };
  const query=async(action,cookie,body)=>{
   const response=await call('/api/account/'+action,{cookie,body});
   assert.equal(response.status,200);
   return JSON.parse(response.content);
  };
  const accountState=async()=> (await owner.query(`SELECT
   (SELECT jsonb_agg(jsonb_build_object('name',q.name,'balance',p.balance,'equipped',q.equipped,
     'epoch',q.auth_epoch,'profile_xmin',q.xmin::text,'wallet_xmin',p.xmin::text) ORDER BY q.id)
     FROM snake_lab.account_profile q JOIN snake_lab.players p USING(id)) AS profiles,
   (SELECT count(*)::int FROM snake_lab.login_session) AS sessions,
   (SELECT jsonb_agg(jsonb_build_array(account_id,item) ORDER BY account_id,item)
     FROM snake_lab.owned_cosmetic) AS cosmetics,
   (SELECT count(*)::int FROM snake_lab.account_event) AS events,
   (SELECT count(*)::int FROM snake_lab.match_receipts) AS receipts,
   (SELECT count(*)::int FROM snake_lab.match_ledger) AS awards`)).rows[0];
  const refusesWrite=async(action,cookie,body)=>{
   const response=await call('/api/account/'+action,{cookie,body});
   assert.equal(response.status,503,action+' must refuse during maintenance');
   assert.deepEqual(JSON.parse(response.content),{error:'account_maintenance'});
   assert.equal(response.headers['set-cookie'],undefined,action+' must not rotate or clear session cookies');
  };
  try{
   const wrongName=child(contenderPort,{SNAKE_PG_TLS_NAME:'wrong-pg-fixture.test'});
   const [failedTls,tlsSignal]=await wrongName.exited();
   assert.equal(typeof failedTls,'number');assert.notEqual(failedTls,0);assert.equal(tlsSignal,null);
   assert.equal(wrongName.announced(),false);
   assert.equal(await lookup(),undefined,'failed TLS startup did not take ownership');
   const first=child(backendPort,{SNAKE_SNAPSHOT_WIRE:COMPACT_SNAPSHOT_V3});
   await first.ready();
   assert.equal((await call('/health')).status,200);
   assert.equal((await call('/deployment-ready')).status,200);
   assert.equal((await call('/api/account/me')).status,401);
   for(const asset of ['/client-compact-v3.js','/snapshot-wire-v3.js'])
    assert.equal((await call(asset)).status,401);
   assert.equal((await call('/deployment-ready',{host:'wrong-host-fixture.test'})).status,421);
   const direct=await fetch('http://127.0.0.1:'+backendPort+'/deployment-ready',{signal:AbortSignal.timeout(6000)});
   assert.equal(direct.status,421);
   await direct.json();
   const entered=await call('/access',{body:new URLSearchParams({code:gateCode})});
   assert.equal(entered.status,303);
   const gate=secureCookie(entered);
   const liveGame=await call('/',{cookie:gate});
   assert.equal(liveGame.status,200);
   assert.match(liveGame.content,/<title>Змейка/);
   assert.doesNotMatch(liveGame.content,/id="temporary-accounts"/);
   assert.match(liveGame.content,/src=["']\/client\.js["']/);
   assert.doesNotMatch(liveGame.content,/client-compact-v3\.js/);
   const optIn=await call('/?wire='+COMPACT_SNAPSHOT_V3,{cookie:gate});
   assert.equal(optIn.status,200);
   assert.match(optIn.content,/src=["']\/client-compact-v3\.js["']/);
   const ambiguous=await call('/?wire='+COMPACT_SNAPSHOT_V3+'&wire='+COMPACT_SNAPSHOT_V3,{cookie:gate});
   assert.match(ambiguous.content,/src=["']\/client\.js["']/);
   for(const asset of ['/client-compact-v3.js','/snapshot-wire-v3.js'])
    assert.equal((await call(asset,{cookie:gate})).status,200);
   const firstAuthority=await lookup();
   assert.equal(firstAuthority.encrypted,true);

   const contender=child(contenderPort);
   const [code,signal]=await contender.exited();
   assert.equal(typeof code,'number');assert.notEqual(code,0);assert.equal(signal,null);
   assert.equal(contender.announced(),false);
   assert.deepEqual(await lookup(),firstAuthority,'failed contender did not change the live owner');
   assert.equal((await call('/deployment-ready')).status,200);

   const cookie=await auth('register',201,gate);
   assert.equal((await query('me',cookie)).balance,100);
   await query('buy',cookie,{itemId:'mint',requestId:'hosted-cli-native-restart-001'});
   await query('equip',cookie,{itemId:'mint'});
   const purchased=await query('me',cookie);
   assert.equal(purchased.balance,40);
   assert.equal(purchased.equipped,'mint');
   const shoppingCookie=await auth('register',201,gate,shopper);
   const shopperBefore=await query('me',shoppingCookie);
   // The refused purchase would otherwise be affordable and unowned.
   assert.equal(shopperBefore.balance,100);
   assert.deepEqual(shopperBefore.inventory,[]);
   const accountBefore=await accountState();
   assert.equal(accountBefore.sessions,2);
   assert.equal(accountBefore.awards,0);
   assert.equal(accountBefore.receipts,0);

   const join=async(body,which)=>{
    const response=await call('/room',{body,cookie:which});
    assert.equal(response.status,201);
    return JSON.parse(response.content);
   };
   const alice=await join({mode:'timed',arena:'night',nick:'Owned',},cookie);
   const guest=await join({code:alice.room,nick:'Guest'},gate);
   assert.equal(alice.room,guest.room);
   assert.equal((await call('/room/'+alice.room+'/stream',{token:alice.token,wire:COMPACT_SNAPSHOT_V3})).status,401);
   const a=await watch(alice,cookie,COMPACT_SNAPSHOT_V3);streams.push(a);
   const b=await watch(guest,gate);streams.push(b);
   const [waitingA,waitingB]=await Promise.all([a.phase('waiting'),b.phase('waiting')]);
   assert.equal(waitingA.packed,true);
   assert.equal(waitingB.packed,false);
   const op=(seat,name,which,body={})=>call('/room/'+seat.room+'/'+name,{body,cookie:which,token:seat.token});
   assert.equal((await op(alice,'start-round',cookie)).status,200);
   await Promise.all([a.phase('countdown'),b.phase('countdown')]);

   assert.equal(first.draining(),true);
   await first.maintained();
   const readiness=await call('/deployment-ready');
   assert.equal(readiness.status,503);
   assert.deepEqual(JSON.parse(readiness.content),{ready:false});
   assert.equal((await call('/health')).status,200);
   assert.deepEqual(await query('me',cookie),purchased);
   await Promise.all([
    refusesWrite('buy',shoppingCookie,blockedPurchase),
    refusesWrite('equip',cookie,{itemId:null}),
    refusesWrite('register',gate,uncreated),
    refusesWrite('login',cookie,account),
    refusesWrite('logout',cookie,{}),
   ]);
   assert.deepEqual(await query('me',cookie),purchased,'pre-match authenticated profile must stay readable');
   assert.deepEqual(await query('me',shoppingCookie),shopperBefore);
   assert.deepEqual(await query('history',cookie),{matches:[],nextCursor:null});
   assert.deepEqual(await accountState(),accountBefore,'refused account actions must not alter stored state');
   t.diagnostic('SIGUSR2: five account POSTs returned 503 without cookies or writes; signed reads intact.');
   const declined=await call('/room',{body:{mode:'timed'},cookie});
   assert.equal(declined.status,503);
   assert.deepEqual(JSON.parse(declined.content),{error:'server_draining'});
   assert.equal(first.draining(),true);
   assert.equal(first.count('closed_postgres_drained'),0,'the committed timed round is still underway');

   const [activeA,activeB]=await Promise.all([a.phase('active'),b.phase('active')]);
   assert.equal(activeA.packed,true);assert.equal(activeB.packed,false);
   const active=activeA.packet;
   // Use ordinary gameplay controls to finish promptly, without changing production timing.
   const pointAtWall=(seat)=>{
    const p=active.players.find(row=>row.id===seat.id);
    assert.ok(p);
    return [[p.x,Math.PI],[active.world.width-p.x,0],[p.y,-Math.PI/2],[active.world.height-p.y,Math.PI/2]]
     .sort((x,y)=>x[0]-y[0])[0][1];
   };
   for(const [seat,which] of [[alice,cookie],[guest,gate]]){
    assert.equal((await op(seat,'input',which,{seq:1,angle:pointAtWall(seat),boost:true})).status,200);
   }
   const [finalA,finalB]=await Promise.all([a.phase('finished'),b.phase('finished')]);
   assert.equal(finalA.packet.round.cause,'eliminated');
   assert.equal(finalA.packed,true);assert.equal(finalB.packed,false);
   assert.deepEqual(finalA.packet.round,finalB.packet.round);
   assert.equal(finalA.packet.round.ranking.length,2);
   let matched=0,compact=0,ordinary=0;
   for(const [tick,x] of a.active){
    const y=b.active.get(tick);if(!y)continue;
    assert.equal(x.packed,true);assert.equal(y.packed,false);
    assert.deepEqual(x.packet,y.packet);
    matched++;compact+=x.bytes;ordinary+=y.bytes;
   }
   assert.ok(matched>=8,'paired active tick witness is too short');
   assert.ok(compact<ordinary,'compact SSE event payload should be smaller in this fixture');
   t.diagnostic('Paired active ticks '+matched+'; compact/ordinary JSON data bytes '+compact+'/'+ordinary);
   await first.drained();
   assert.equal(first.count('closed_postgres_maintenance_started'),1);
   assert.equal(first.count('closed_postgres_drained'),1);
   assert.equal((await call('/deployment-ready')).status,503);
   assert.equal((await call('/health')).status,200);
   assert.deepEqual(await lookup(),firstAuthority,'fully drained owner stays authoritative until TERM');
   const blockedAfterDrain=child(contenderPort);
   const [blockedCode,blockedSignal]=await blockedAfterDrain.exited();
   assert.equal(typeof blockedCode,'number');assert.notEqual(blockedCode,0);assert.equal(blockedSignal,null);
   assert.equal(blockedAfterDrain.announced(),false);
   assert.deepEqual(await lookup(),firstAuthority);
   a.close();b.close();
   let previous;
   for(let i=0;i<35;i++){
    previous=await query('me',cookie);
    if(previous.balance===50)break;
    await delay(40);
   }
   assert.equal(previous.balance,50);
   assert.equal(previous.equipped,'mint');
   assert.equal(previous.recentMatches.length,1);
   assert.equal(previous.recentMatches[0].coins,10);
   assert.equal((await query('history',cookie)).matches.length,1);
   assert.deepEqual(await query('me',shoppingCookie),shopperBefore,'non-participant must not receive coins');
   await refusesWrite('equip',cookie,{itemId:null});
   assert.deepEqual(await query('me',cookie),previous,'maintenance freeze persists after complete drain');
   assert.equal(first.stopping(),true);
   assert.deepEqual(await first.exited(),[0,null]);
   assert.equal((await call('/deployment-ready')).status,502);

   const second=child(backendPort);
   await second.ready();
   assert.equal((await call('/deployment-ready')).status,200);
   const nextAuthority=await lookup();
   assert.equal(nextAuthority.encrypted,true);
   assert.notEqual(nextAuthority.epoch,firstAuthority.epoch);
   const cookieAgain=await auth('login',200,gate);
   assert.deepEqual(await query('me',cookieAgain),previous);
   // A retry of an earlier refused purchase/equip is now legal on the new owner.
   const reserve=await query('buy',shoppingCookie,blockedPurchase);
   assert.equal(reserve.balance,40);
   assert.deepEqual(reserve.inventory,['mint']);
   const afterEquip=await query('equip',cookieAgain,{itemId:null});
   assert.equal(afterEquip.equipped,null);
   assert.equal(afterEquip.balance,50);
   assert.equal(afterEquip.recentMatches.length,1);
   const defaultPage=await call('/?wire='+COMPACT_SNAPSHOT_V3,{cookie:gate});
   assert.match(defaultPage.content,/src=["']\/client\.js["']/);
   assert.doesNotMatch(defaultPage.content,/client-compact-v3\.js/);
   for(const asset of ['/client-compact-v3.js','/snapshot-wire-v3.js'])
    assert.equal((await call(asset,{cookie:gate})).status,404);
   const defaultSeat=await join({mode:'timed',nick:'Default off'},gate);
   const defaultStream=await watch(defaultSeat,gate,COMPACT_SNAPSHOT_V3);streams.push(defaultStream);
   assert.equal((await defaultStream.phase('waiting')).packed,false);
   defaultStream.close();
   const {rows:[persisted]}=await owner.query(`SELECT
    (SELECT count(*)::int FROM snake_lab.players) AS profiles,
    (SELECT count(*)::int FROM snake_lab.account_event WHERE event_key LIKE 'purchase:%') AS purchases,
    (SELECT count(*)::int FROM snake_lab.match_ledger) AS awards`);
   assert.deepEqual(persisted,{profiles:2,purchases:2,awards:1});
   assert.equal(second.stopping(),true);
   assert.deepEqual(await second.exited(),[0,null]);
   for(const running of children)assert.equal(running.noCredentials(),true);
  }finally{
   for(const stream of streams)stream.close();
   await Promise.all(children.map(running=>running.force()));
  }
 });
