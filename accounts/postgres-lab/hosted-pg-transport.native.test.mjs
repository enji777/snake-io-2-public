import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,rm,writeFile,chmod} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import {Client,Pool} from 'pg';
import {openVerifiedPostgresRuntime} from './hosted-pg-transport.mjs';

const tlsServerName='snake-pg-fixture.test';
const alea=()=>randomBytes(24).toString('hex');
const postgresDriver={Client,Pool};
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
 const directory=await mkdtemp(join(tmpdir(),'snake-pg-native-tls-'));
 let engine,owner,started=false;
 t.after(async()=>{
  try{try{if(owner)await owner.end();}finally{if(started)await engine.stop();}}
  finally{await rm(directory,{recursive:true,force:true});}
 });
 const openssl=args=>{
  const result=spawnSync('openssl',args,{cwd:directory,stdio:'ignore',timeout:8000});
  assert.equal(result.status,0,'synthetic TLS certificate generation failed');
 };
 for(const name of ['issuer','wrong-issuer']){
  openssl(['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1',
   '-subj','/CN=Snake test CA','-addext','basicConstraints=critical,CA:TRUE',
   '-keyout',name+'.key','-out',name+'.pem']);
 }
 openssl(['req','-new','-newkey','rsa:2048','-nodes','-subj','/CN='+tlsServerName,
  '-keyout','server.key','-out','server.csr']);
 await chmod(join(directory,'server.key'),0o600);
 await writeFile(join(directory,'leaf.ext'),[
  'subjectAltName=DNS:'+tlsServerName,'extendedKeyUsage=serverAuth','basicConstraints=critical,CA:FALSE'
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
  wrongCA:await readFile(join(directory,'wrong-issuer.pem'),'utf8')};
}

test('native PostgreSQL accepts a pinned TLS issuer and DNS name, rejects mismatch without opening a runtime pool', {timeout:30000}, async t=>{
 const fixture=await nativeTlsFixture(t);
 const {options,owner}=fixture;
 let constructed=0;
 class ObservedPool extends Pool {
  constructor(config){
   super(config);
   constructed++;
  }
 }
 const open=overrides=>openVerifiedPostgresRuntime({...options,...overrides},{Client,Pool:ObservedPool});
 const isFixed=expected=>error=>error instanceof Error&&error.message===expected&&
  !String(error.stack).includes(options.password)&&!Object.hasOwn(error,'cause');
 await assert.rejects(open({caPem:fixture.wrongCA}),isFixed('postgres_transport_unverified'));
 await assert.rejects(open({tlsServerName:'wrong-pg-fixture.test'}),isFixed('postgres_transport_unverified'));
 await assert.rejects(open({accountEconomyProfile:'public-v1'}),isFixed('postgres_target_preflight_failed'));
 assert.equal(constructed,0);
 const pool=await openVerifiedPostgresRuntime(options,postgresDriver);
 try{
  assert.equal(pool.totalCount,0,'validated preflight does not leave a connected pool');
  const session=await pool.connect();
  try{
   const expected=(await session.query(`SELECT pg_backend_pid() AS pid,
    current_user::text AS role,current_database() AS database,
    (SELECT ssl FROM pg_catalog.pg_stat_ssl WHERE pid=pg_backend_pid()) AS encrypted`)).rows[0];
   assert.deepEqual(expected,{pid:session.processID,role:'snake_runtime',database:'postgres',encrypted:true});
   const {rows:[again]}=await session.query('SELECT pg_backend_pid() AS pid');
   assert.equal(again.pid,expected.pid,'checked-out session keeps its backend across queries');
  }finally{session.release();}
 }finally{await pool.end();}
 const {rows:[authority]}=await owner.query('SELECT count(*)::int AS owners FROM snake_lab.simulation_authority_v1');
 assert.equal(authority.owners,0,'transport/preflight never claims match authority');
});

test('fresh TLS-verified game pools preserve a gated account and its equipped cosmetic after clean restart', {timeout:30000}, async t=>{
 const {owner,options}=await nativeTlsFixture(t);
 const {openDurablePostgresServer}=await import('./durable-server.mjs');
 const {makeStagingGate,digest}=await import('../../staging/gate.mjs');
 const origin='https://snake-app-fixture.test',gateCode='synthetic-restart-gate';
 const credentials={username:'HostedTlsFixture',password:'only-synthetic-strong-74'};
 const seenLosses=[];
 async function run(check){
  const pool=await openVerifiedPostgresRuntime(options,postgresDriver);
  let game;
  try{
   game=await openDurablePostgresServer(pool,{
    accountsOptions:{publicOrigin:origin,secureCookies:true,accountEconomyProfile:options.accountEconomyProfile},
    serverOptions:{publicOrigin:origin,secureCookies:true,...makeStagingGate({codeHash:digest(gateCode)})},
    onAuthorityLost:error=>{seenLosses.push(error);},
   });
   game.listen(0,'127.0.0.1');
   await once(game,'listening');
   const url='http://127.0.0.1:'+game.address().port;
   // Direct loopback is the reverse-proxy side of this hosted-style fixture.
   // Explicit cookie forwarding, not a browser/provider TLS check.
   const request=(path,{body,cookie}={})=>fetch(url+path,{
    redirect:'manual',signal:AbortSignal.timeout(6000),
    method:body?'POST':'GET',headers:{origin,...(cookie?{cookie}:{}),
     ...(body instanceof URLSearchParams?{}:body?{'content-type':'application/json'}:{})},
    body:body instanceof URLSearchParams?body:body?JSON.stringify(body):undefined,
   });
   const blocked=await request('/api/account/me');
   assert.equal(blocked.status,401);await blocked.json();
   const access=await request('/access',{body:new URLSearchParams({code:gateCode})});
   assert.equal(access.status,303);await access.arrayBuffer();
   const cookieOf=response=>{
    const cookie=response.headers.get('set-cookie');
    assert.match(cookie,/HttpOnly.*SameSite=Strict.*Secure/);
    return cookie.split(';')[0];
   };
   const gate=cookieOf(access);
   const auth=async(type,status)=>{
    const response=await request('/api/account/'+type,{body:credentials,cookie:gate});
    assert.equal(response.status,status);await response.json();
    return gate+'; '+cookieOf(response);
   };
   const account=async(action,cookie,body)=>{
    const response=await request('/api/account/'+action,{cookie,body});
    assert.equal(response.status,200);return response.json();
   };
   const {rows:[authority]}=await owner.query(`SELECT a.epoch,
    (SELECT ssl FROM pg_catalog.pg_stat_ssl WHERE pid=a.backend_pid) AS encrypted
    FROM snake_lab.simulation_authority_v1 a`);
   assert.equal(authority.encrypted,true,'match owner holds the authority through a real TLS connection');
   return {epoch:authority.epoch,result:await check(auth,account)};
  }finally{
   if(game)await game.stop();else await pool.end();
  }
 }
 const first=await run(async(auth,account)=>{
  const cookie=await auth('register',201);
  assert.equal((await account('me',cookie)).balance,100);
  await account('buy',cookie,{itemId:'mint',requestId:'hosted-tls-restart-001'});
  await account('equip',cookie,{itemId:'mint'});
  const profile=await account('me',cookie);
  assert.equal(profile.balance,40);
  assert.equal(profile.equipped,'mint');
  return profile;
 });
 const second=await run(async(auth,account)=>{
  const cookie=await auth('login',200);
  const profile=await account('me',cookie);
  assert.deepEqual(profile,first.result);
  return profile;
 });
 assert.notEqual(second.epoch,first.epoch,'fresh game owns a new authority epoch');
 assert.deepEqual(seenLosses,[]);
 const {rows:[persisted]}=await owner.query(`SELECT
  (SELECT count(*)::int FROM snake_lab.players) AS profiles,
  (SELECT count(*)::int FROM snake_lab.account_event WHERE event_key LIKE 'purchase:%') AS purchases,
  (SELECT count(*)::int FROM snake_lab.match_ledger) AS awards`);
 assert.deepEqual(persisted,{profiles:1,purchases:1,awards:0});
});
