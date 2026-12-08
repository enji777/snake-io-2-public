import test from 'node:test';
import {randomBytes,randomUUID} from 'node:crypto';
import EmbeddedPostgres from 'embedded-postgres';
import {Client} from 'pg';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer as netServer} from 'node:net';
import {request} from 'node:https';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openOwnedPostgresStagingLab} from '../../staging/persistent-lab.mjs';
import {digest} from '../../staging/gate.mjs';
import {COMPACT_SNAPSHOT_V3,decodeSnapshot} from '../../online/public/snapshot-wire-v3.js';

const pass='synthetic-native-drain-code';
const account={username:'Gated_Drain_QA',password:'only-a-test-graceful-drain-927'};
const cookie=r=>r.headers['set-cookie'][0].split(';')[0];
async function fixture(t,{accountFeatures=false,abortDiagnostics=false}={}){
 const directory=await mkdtemp(join(tmpdir(),'snake-stage-pg-owned-'));
 const certs=await mkdtemp(join(tmpdir(),'snake-stage-drain-cert-'));


 const keyPath=join(certs,'key.pem'),certPath=join(certs,'cert.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1',
  '-subj','/CN=Local disposable drain test','-addext','subjectAltName=IP:127.0.0.1',
  '-keyout',keyPath,'-out',certPath],{stdio:'ignore',timeout:6000});
 const [key,cert]=await Promise.all([readFile(keyPath),readFile(certPath)]);
 const reservation=netServer();
 reservation.listen(0,'127.0.0.1');await once(reservation,'listening');
 const port=reservation.address().port;
 await new Promise((ok,no)=>reservation.close(e=>e?no(e):ok()));
 const origin='https://127.0.0.1:'+port;
 const probe=netServer().listen(0,'127.0.0.1');await once(probe,'listening');
 const pgPort=probe.address().port;await new Promise(r=>probe.close(r));
 const ownerPassword=randomBytes(24).toString('hex'),password=randomBytes(24).toString('hex');
 const database='snake_lab_owned_'+randomBytes(6).toString('hex');
 const embedded=new EmbeddedPostgres({databaseDir:join(directory,'db'),user:'snakeqa',password:ownerPassword,port:pgPort,
  persistent:true,authMethod:'scram-sha-256',initdbFlags:['--locale=C','--encoding=UTF8'],
  postgresFlags:['-c','listen_addresses=127.0.0.1','-c','unix_socket_directories='],onLog:()=>{}});
 // Cleanup in one after hook, in the necessary order even on assertion failure.
 const cleanup=[()=>rm(certs,{force:true,recursive:true}),()=>rm(directory,{force:true,recursive:true})];
 t.after(async()=>{for(const stop of cleanup.reverse())await stop();});
 await embedded.initialise();await embedded.start();cleanup.push(()=>embedded.stop());
 await embedded.createDatabase(database);
 const db=new Client({user:'snakeqa',password:ownerPassword,port:pgPort,database,host:'127.0.0.1'});
 await db.connect();cleanup.push(()=>db.end());
 for(const name of ['schema.sql','account-schema.sql'])await db.query(await readFile(new URL(name,import.meta.url),'utf8'));
 await db.query("CREATE ROLE snake_runtime NOINHERIT LOGIN PASSWORD '"+password+"'");
 for(const name of ['runtime-grants.sql','lifecycle-v1.sql'])await db.query(await readFile(new URL(name,import.meta.url),'utf8'));
 if(abortDiagnostics)await db.query(await readFile(new URL('ops-abort-diagnostics-v1.sql',import.meta.url),'utf8'));
 let recovery;
 if(accountFeatures){
  const recoveryPassword=randomBytes(24).toString('hex'),ownerIncarnation=randomUUID();
  await db.query('CREATE ROLE snake_recovery_owner NOLOGIN NOINHERIT; CREATE ROLE snake_recovery_runtime NOLOGIN NOINHERIT;');
  await db.query(await readFile(new URL('recovery-v1.sql',import.meta.url),'utf8'));
  await db.query("CREATE ROLE snake_recovery_fixture LOGIN NOINHERIT PASSWORD '"+recoveryPassword+"'; GRANT snake_recovery_runtime TO snake_recovery_fixture;");
  await db.query('UPDATE snake_lab.account_recovery_control_v1 SET enabled=true,incarnation=$1',[ownerIncarnation]);
  recovery={password:recoveryPassword,ownerIncarnation,ownerPassword};
 }
 return {directory,port,origin,tls:{key,cert},codeHash:digest(pass),cleanup,db,recovery,owned:{
  root:directory,postmaster:embedded.process,port:pgPort,database,password}};
}

async function start(f,{seconds=.7,countdown=.12,ops=true,sessionRevocation=false,accountExport=false,accountRecovery,compact=false,abortDiagnostics=false,blockDiagnostics=false,accountEconomyProfile}={}){
 const options={owned:f.owned,codeHash:f.codeHash,publicOrigin:f.origin,
  tls:f.tls,sessionRevocation,accountRecovery,accountExport,compact,abortDiagnostics,blockDiagnostics,accountEconomyProfile,roundOptions:{seconds,countdown},onAuthorityLost:()=>{f.lost=true;},
  ...(ops?{operatorCodeHash:digest('local-fixture-operator-code-51')}:{})};
 const lab=await openOwnedPostgresStagingLab(options);
 f.cleanup.push(()=>lab.stop());
 assert.throws(()=>lab.listen(f.port,'0.0.0.0'),{message:'owned_stage_lab_loopback_bind_required'});
 assert.throws(()=>lab.listen(0,'127.0.0.1'),{message:'owned_stage_lab_tls_port_required'});
 lab.listen(f.port,'127.0.0.1');await once(lab,'listening');
 const raw=(path,{body,form,headers={}}={})=>new Promise((resolve,reject)=>{
  const data=body?JSON.stringify(body):form?new URLSearchParams(form).toString():undefined;
  const req=request(f.origin+path,{ca:f.tls.cert,method:data?'POST':'GET',headers:{
   ...(data?{'content-length':Buffer.byteLength(data),'content-type':body?'application/json':'application/x-www-form-urlencoded'}:{}),
    ...headers},signal:AbortSignal.timeout(6000)},resolve);
  req.on('error',reject);req.end(data);
 });
 const call=async(path,options)=>{
  const res=await raw(path,options);
  const bytes=[];
  for await(const data of res)bytes.push(data);
  return {status:res.statusCode,headers:res.headers,body:Buffer.concat(bytes).toString()};
 };
 return {lab,raw,call,gate:async()=>cookie(await call('/access',{form:{code:pass}}))};
}

function follow(res){
 let buffer='',all=[],ended=false,failed,resolveDone;
 const watchers=new Set();
 const done=new Promise(resolve=>{resolveDone=resolve;});
 const wake=()=>{for(const update of watchers)update();};
 function close(error){
  if(ended)return;
  failed=error;ended=true;resolveDone({complete:res.complete,error:failed,all});
  wake();
 }
 res.setEncoding('utf8');
 res.on('data',data=>{
  buffer+=data;
  for(;;){
   const end=buffer.indexOf('\n\n');
   if(end<0)break;
   const packet=buffer.slice(0,end);buffer=buffer.slice(end+2);
   const prefix='event: snapshot\ndata: ';
   if(packet.startsWith(prefix)){all.push(JSON.parse(packet.slice(prefix.length)));wake();}
  }
 });
 res.on('error',close);
 res.on('end',()=>close());
 res.on('close',()=>close(new Error('unclean_sse_close')));
 return {done,phase:name=>new Promise((resolve,reject)=>{
  const timeout=setTimeout(()=>{watchers.delete(update);reject(Error('missing_phase:'+name));},4000);
  function update(){
   const value=all.find(frame=>frame.round?.phase===name);
   if(value||ended){clearTimeout(timeout);watchers.delete(update);}
   if(value)resolve(value);else if(ended)reject(failed??Error('unexpected_eof'));
  }
  watchers.add(update);update();
 })};
}

test('owned native Postgres TLS stage and separate read-only operator panel share one paid game', {timeout:30000}, async t=>{
 const f=await fixture(t,{abortDiagnostics:true});
 await assert.rejects(openOwnedPostgresStagingLab({owned:{...f.owned,database:'postgres'},codeHash:f.codeHash,publicOrigin:f.origin,
  tls:f.tls,onAuthorityLost:()=>{}}),{message:'owned_stage_pg_fixture_required'});
 await assert.rejects(openOwnedPostgresStagingLab({owned:{...f.owned,password:'0'.repeat(48)},codeHash:f.codeHash,publicOrigin:f.origin,
  tls:f.tls,onAuthorityLost:()=>{}}),{message:'owned_stage_pg_fixture_required'});
 const prior=await start(f,{ops:false});const priorGate=await prior.gate();
 assert.equal((await prior.call('/ops',{headers:{cookie:priorGate}})).status,404);
 assert.equal((await prior.call('/client-compact-v3.js',{headers:{cookie:priorGate}})).status,404);
 assert.doesNotMatch((await prior.call('/?wire='+COMPACT_SNAPSHOT_V3,{headers:{cookie:priorGate}})).body,/client-compact-v3/);
 await prior.lab.stop();
 const live=await start(f,{seconds:2.1,sessionRevocation:true,compact:true,abortDiagnostics:true});const gate=await live.gate();
 const auditState=async()=>f.db.query(`SELECT abort_reason, count(*)::int AS n FROM snake_lab.match_lifecycle_v1
  WHERE state='aborted' GROUP BY abort_reason ORDER BY abort_reason`);
 await f.db.query(`INSERT INTO snake_lab.match_lifecycle_v1(match_id,authority,start_payload,state,started_at,abort_reason) VALUES
  ('private-restart-fixture',$1,'private-synthetic-payload','aborted',clock_timestamp(),'server_restart'),
  ('private-roster-fixture',$1,'private-synthetic-payload','aborted',clock_timestamp(),'roster_changed'),
  ('private-old-fixture',$1,'private-synthetic-payload','aborted',clock_timestamp()-interval '2 days','server_restart')`,[randomUUID()]);
 const auditBefore=(await auditState()).rows;
 const privileges=(await f.db.query(`SELECT has_table_privilege('snake_runtime','snake_lab.match_lifecycle_v1','SELECT') AS read,
  has_table_privilege('snake_runtime','snake_lab.match_lifecycle_v1','UPDATE') AS write`)).rows[0];
 assert.deepEqual(privileges,{read:false,write:false});
 const game={cookie:gate,origin:f.origin},code='local-fixture-operator-code-51';
 const experimental='/?wire='+COMPACT_SNAPSHOT_V3;
 assert.match((await live.call(experimental,{headers:game})).body,/client-compact-v3/);
 for(const headers of [{...game,via:'1.1 fixture'},{...game,cookie:gate+'; '+gate},{}]){
  assert.doesNotMatch((await live.call(experimental,{headers})).body,/client-compact-v3/);
 }
 assert.doesNotMatch((await live.call(experimental+'&wire='+COMPACT_SNAPSHOT_V3,{headers:game})).body,/client-compact-v3/);
 assert.equal((await live.call('/client-compact-v3.js',{headers:game})).status,200);
 assert.equal((await live.call('/client-compact-v3.js?query',{headers:game})).status,404);
 assert.equal((await live.call('/client-compact-v3.js',{headers:{...game,via:'1.1 fixture'}})).status,404);
 assert.equal((await live.call('/client-compact-v2.js',{headers:game})).status,404);
 assert.equal((await live.call('/snapshot-wire-v3.js')).status,401);
 assert.equal((await live.call('/api/ops/status')).status,401);
 assert.equal(JSON.parse((await live.call('/api/ops/status',{headers:game})).body).error,'operator_access_required');
 const sign=await live.call('/ops/access',{form:{code},headers:game});
 assert.equal(sign.status,303);assert.match(sign.headers['set-cookie'][0],/HttpOnly; Secure; SameSite=Strict/);
 const auth={...game,cookie:gate+'; '+cookie(sign)};
 assert.equal((await live.call('/api/ops/status',{headers:{...auth,via:'1.1 fixture'}})).status,404);
 await f.db.query(`INSERT INTO snake_lab.match_receipts(match_id,payload,retry_at,attempts) VALUES
  ('fixture-pending','private-test-value',clock_timestamp()+interval '60 minutes',0),
  ('fixture-review','private-test-value',clock_timestamp()+interval '60 minutes',3)`);
 const register=async username=>{
  const r=await live.call('/api/account/register',{body:{...account,username},headers:game});
  assert.equal(r.status,201);return gate+'; '+cookie(r);
 };
 const aCookie=await register('StagePgA'),bCookie=await register('StagePgB');
 assert.match((await live.call('/profile',{headers:{cookie:aCookie}})).body,/data-session-revocation-ui/);
 assert.doesNotMatch((await live.call('/profile',{headers:{cookie:aCookie,via:'1.1 fixture'}})).body,/data-session-revocation-ui/);
 const login=await live.call('/api/account/login',{body:{...account,username:'StagePgA'},headers:game});
 assert.equal(login.status,200);
 const second=gate+'; '+cookie(login);
 const csrf=await live.call('/api/account/session-csrf',{headers:{cookie:second}});
 assert.equal(csrf.status,200);
 const revokeHeaders={cookie:second,origin:f.origin,'x-csrf-token':JSON.parse(csrf.body).csrfToken};
 assert.equal((await live.call('/api/account/logout-all',{body:{},headers:{...revokeHeaders,via:'1.1 fixture'}})).status,404);
 const enter=async (data,cookie)=>{
  const response=await live.call('/room',{body:data,headers:{cookie,origin:f.origin}});
  assert.equal(response.status,201);return JSON.parse(response.body);
 };
 const a=await enter({mode:'timed',nick:'PrivateA'},aCookie);
 const b=await enter({code:a.room,nick:'PrivateB'},bCookie);
 const round='/room/'+a.room;
 const roomHeaders=(p,c)=>({authorization:'Bearer '+p.token,cookie:c,origin:f.origin});
 // Requests with a valid seat but a forwarded or repeated opt-in keep
 // their existing authorized match access and never switch the stream.
 const forwarded=await enter({code:a.room,nick:'ForwardedFixture'},gate);
 const duplicate=await enter({code:a.room,nick:'DuplicateFixture'},gate);
 const forwardedStream=await live.raw(round+'/stream',{headers:{...roomHeaders(forwarded,gate),
  'X-Snake-Snapshot':COMPACT_SNAPSHOT_V3,via:'1.1 fixture'}});
 const duplicateStream=await live.raw(round+'/stream',{headers:{...roomHeaders(duplicate,gate),
  'X-Snake-Snapshot':[COMPACT_SNAPSHOT_V3,COMPACT_SNAPSHOT_V3]}});
 f.cleanup.push(()=>{forwardedStream.destroy();duplicateStream.destroy();});
 const [forwardedWaiting,duplicateWaiting]=await Promise.all([
  follow(forwardedStream).phase('waiting'),follow(duplicateStream).phase('waiting')]);
 assert.equal(forwardedWaiting.wire,undefined);
 assert.equal(duplicateWaiting.wire,undefined);
 const ar=await live.raw(round+'/stream',{headers:roomHeaders(a,aCookie)});
 const br=await live.raw(round+'/stream',{headers:{...roomHeaders(b,bCookie),'X-Snake-Snapshot':COMPACT_SNAPSHOT_V3}});
 f.cleanup.push(()=>{ar.destroy();br.destroy();});
 const fa=follow(ar),fb=follow(br);
 assert.equal((await live.call(round+'/start-round',{body:{},headers:roomHeaders(a,aCookie)})).status,200);
 const [legacyActive,compactActive]=await Promise.all([fa.phase('active'),fb.phase('active')]);
 assert.equal(legacyActive.wire,undefined);assert.equal(compactActive.wire,COMPACT_SNAPSHOT_V3);
 assert.equal(compactActive.tick,legacyActive.tick);assert.deepEqual(decodeSnapshot(compactActive),legacyActive);
 const shots=await Promise.all(Array.from({length:5},()=>live.call('/api/ops/status',{headers:auth})));
 for(const shot of shots){
  assert.equal(shot.status,200);assert.equal(JSON.parse(shot.body).rooms.active,1);
  assert.deepEqual(JSON.parse(shot.body).queue,{queued:1,needsReview:1,settled:0});
  assert.deepEqual(JSON.parse(shot.body).aborts,{serverRestart:1,rosterChanged:1});
  assert.doesNotMatch(shot.body,/fixture-pending|private-test-value|PrivateA|PrivateB|private-restart-fixture|private-synthetic-payload/);
 }
 const revoke=await live.call('/api/account/logout-all',{body:{},headers:revokeHeaders});
 assert.equal(revoke.status,200);assert.match(revoke.headers['set-cookie'][0],/Max-Age=0; Secure/);
 for(const cookie of [aCookie,second])assert.equal((await live.call('/api/account/me',{headers:{cookie}})).status,401);
 assert.equal((await live.call('/api/account/me',{headers:{cookie:bCookie}})).status,200);
 const [x,y]=await Promise.all([fa.phase('finished'),fb.phase('finished')]);
 assert.deepEqual(x,decodeSnapshot(y));
 let after;
 for(let i=0;i<8;i++){
  after=JSON.parse((await live.call('/api/ops/status',{headers:auth})).body);
  if(after.queue?.settled===1)break;
  await delay(250);
 }
 assert.equal(after.rooms.active,0);
 assert.deepEqual(after.queue,{queued:1,needsReview:1,settled:1});
 const {rows:[db]}=await f.db.query(`SELECT
  (SELECT array_agg(balance ORDER BY id) FROM snake_lab.players) AS balances,
  (SELECT count(*)::int FROM snake_lab.match_ledger WHERE coins=10) AS ledger,
  (SELECT array_agg(attempts ORDER BY attempts) FROM snake_lab.match_receipts WHERE settled_at IS NULL) AS attempts`);
 assert.deepEqual(db,{balances:[110,110],ledger:2,attempts:[0,3]});assert.notEqual(f.lost,true);
 assert.deepEqual((await auditState()).rows,auditBefore);
});

test('native private account features combine without disclosing or mutating unrelated data',{timeout:30000},async t=>{
 const f=await fixture(t,{accountFeatures:true});
 const prior=await start(f,{ops:false});const priorGate=await prior.gate();
 for(const path of ['/api/account/export-csrf','/api/account/session-csrf','/api/account/recovery/redeem-csrf','/recovery-bridge.mjs'])
  assert.equal((await prior.call(path,{headers:{cookie:priorGate}})).status,404);
 await prior.lab.stop();
 await assert.rejects(openOwnedPostgresStagingLab({owned:f.owned,codeHash:f.codeHash,publicOrigin:f.origin,tls:f.tls,
  onAuthorityLost:()=>{},accountRecovery:{...f.recovery,ownerIncarnation:randomUUID()}}),
 {message:'owned_stage_pg_recovery_fixture_required'});
 const live=await start(f,{sessionRevocation:true,accountRecovery:f.recovery,accountExport:true});
 const gate=await live.gate(),origin=f.origin;
 const call=(path,{body,cookie=gate,headers={}}={})=>live.call(path,{body,headers:{cookie,origin,...headers}});
 const owner='NativeFeatureA',peer='NativeFeatureB',newPassword='fixture-only-new-password-12482';
 const auth=async(action,username,password=account.password)=>{
  const reply=await call('/api/account/'+action,{body:{username,password}});
  assert.equal(reply.status,action==='register'?201:200);return gate+'; '+cookie(reply);
 };
 const a=await auth('register',owner),old=await auth('login',owner),b=await auth('register',peer);
 const page=await call('/profile',{cookie:a});
 assert.match(page.body,/data-account-recovery-ui/);assert.match(page.body,/data-local-account-export/);
 assert.match(page.body,/data-session-revocation-ui/);
 const localProof=async (leaf,cookie)=>{
  const result=await call('/api/account/'+leaf,{cookie});assert.equal(result.status,200);return JSON.parse(result.body).csrfToken;
 };
 // Disconnect only the disposable PostgreSQL backend waiting on the
 // revocation row lock, not the room authority or any shared service.
 await f.db.query('BEGIN');
 const unblocked=await f.db.query('SELECT id FROM snake_lab.account_profile WHERE name=$1 FOR UPDATE',[owner]);
 assert.equal(unblocked.rows.length,1);
 try{
  const header={'x-csrf-token':await localProof('session-csrf',a)};
  const request=call('/api/account/logout-all',{body:{},cookie:a,headers:header});
  let pid;
  for(let i=0;i<70&&!pid;i++){
   await f.db.query('SELECT pg_catalog.pg_stat_clear_snapshot()');
   const {rows}=await f.db.query(`SELECT pid FROM pg_catalog.pg_stat_activity
    WHERE usename='snake_runtime' AND wait_event_type='Lock' AND
     query='SELECT 1 FROM snake_lab.account_profile WHERE id=$1 FOR UPDATE'`);
   pid=rows[0]?.pid;
   if(!pid)await delay(15);
  }
  assert.ok(pid,'revocation should be blocked on its own row');
  const terminated=await f.db.query('SELECT pg_terminate_backend($1) AS stopped',[pid]);
  assert.equal(terminated.rows[0].stopped,true);
  assert.equal((await request).status,500);
 }finally{await f.db.query('ROLLBACK');}
 for(const session of [a,old,b])assert.equal((await call('/api/account/me',{cookie:session})).status,200);
 assert.notEqual(f.lost,true);
 const before=await localProof('export-csrf',a);
 const doExport=(cookie,proof,currentPassword)=>call('/api/account/export',{body:{currentPassword},cookie,headers:{'x-snake-export-csrf':proof}});
 assert.equal((await doExport(a,before,'synthetic-wrong-password-999')).status,401);
 const issued=await call('/api/account/recovery/generate',{body:{currentPassword:account.password},
  cookie:a,headers:{'x-csrf-token':await localProof('recovery/issue-csrf',a)}});
 assert.equal(issued.status,201);
 const {codes}=JSON.parse(issued.body);assert.equal(codes.length,10);
 const redeem=async()=>{
  const ready=await call('/api/account/recovery/redeem-csrf');assert.equal(ready.status,200);
  return call('/api/account/recovery/redeem',{cookie:gate+'; '+cookie(ready),
   headers:{'x-csrf-token':JSON.parse(ready.body).csrfToken},body:{username:owner,code:codes[0],newPassword}});
 };
 assert.equal((await redeem()).status,200);assert.equal((await redeem()).status,401);
 for(const session of [a,old])assert.equal((await call('/api/account/me',{cookie:session})).status,401);
 assert.equal((await call('/api/account/login',{body:{username:owner,password:account.password}})).status,401);
 assert.equal((await call('/api/account/me',{cookie:b})).status,200);
 const newCookie=await auth('login',owner,newPassword);
 assert.equal((await doExport(newCookie,before,newPassword)).status,403);
 const downloaded=await doExport(newCookie,await localProof('export-csrf',newCookie),newPassword);
 assert.equal(downloaded.status,200);assert.match(downloaded.headers['content-disposition'],/^attachment;/);
 assert.ok(Buffer.byteLength(downloaded.body)<=32768);
 assert.match(downloaded.body,/NativeFeatureA/);assert.doesNotMatch(downloaded.body,/NativeFeatureB|password|csrf|auth_epoch/);
 const {rows:[db]}=await f.db.query(`SELECT
  (SELECT array_agg(balance ORDER BY id) FROM snake_lab.players) AS balances,
  (SELECT count(*)::int FROM snake_lab.account_recovery_codes_v1 WHERE used_at IS NOT NULL) AS used,
  (SELECT count(*)::int FROM snake_lab.match_ledger) AS ledger`);
 assert.deepEqual(db,{balances:[100,100],used:1,ledger:0});
});

test('owned native block diagnostics reject no operator code or missing read-only schema at startup',async t=>{
 const f=await fixture(t);
 await assert.rejects(start(f,{ops:false,blockDiagnostics:true}),{message:'owned_stage_pg_configuration'});
 await assert.rejects(start(f,{blockDiagnostics:true}),{message:'owned_stage_pg_fixture_required'});
 const prior=await start(f);
 const gate=await prior.gate();
 const auth=cookie(await prior.call('/ops/access',{form:{code:'local-fixture-operator-code-51'},headers:{cookie:gate,origin:f.origin}}));
 const response=await prior.call('/api/ops/status',{headers:{cookie:gate+'; '+auth}});
 assert.equal(response.status,200);
 assert.ok(!Object.hasOwn(JSON.parse(response.body),'blocks'));
});

test('owned native economy profiles start new release accounts at zero and preserve earlier data', {timeout:30000},async t=>{
 const f=await fixture(t);
 await assert.rejects(start(f,{accountEconomyProfile:'public-v1'}),{message:'account_economy_profile_mismatch'});
 const call=(target,lab,gate,session,body)=>lab.call('/api/account/'+target,{body,headers:{
  cookie:gate+(session?'; '+session:''),origin:f.origin
 }});
 const auth=async(target,name,lab,gate)=>{
  const reply=await call(target,lab,gate,null,{username:name,password:account.password});
  assert.equal(reply.status,target==='register'?201:200);return {session:cookie(reply),data:JSON.parse(reply.body)};
 };
 const buy=async(lab,gate,who)=>call('buy',lab,gate,who.session,
   {itemId:'mint',expectedPrice:60,expectedAccount:who.data.id,requestId:'owned-release-profile-buy-once'});
 await assert.rejects(start(f,{accountEconomyProfile:'not-a-real-profile'}),{message:'unknown_account_economy_profile'});
 const demo=await start(f);const firstGate=await demo.gate();
 const legacy=await auth('register','PrevDemoProfileQA',demo,firstGate);
 assert.equal(legacy.data.balance,100);
 assert.equal((await buy(demo,firstGate,legacy)).status,200);
 assert.equal((await call('equip',demo,firstGate,legacy.session,{itemId:'mint'})).status,200);
 await f.db.query(await readFile(new URL('./account-economy-fence-v1.sql',import.meta.url),'utf8'));
 await f.db.query('BEGIN');
 let attempt;
 try{
  await f.db.query("UPDATE snake_lab.account_economy_config_v1 SET profile='public-v1'");
  attempt=call('register',demo,firstGate,null,{username:'StaleDemoProcessQA',password:account.password});
  let waiting=false;
  for(let i=0;i<100&&!waiting;i++){
   waiting=(await f.db.query(`SELECT EXISTS(SELECT 1 FROM pg_locks
    WHERE locktype='advisory' AND classid=1397637451 AND objid=20261205 AND NOT granted) AS waiting`)).rows[0].waiting;
   if(!waiting)await delay(20);
  }
  assert.equal(waiting,true,'registration waited at the profile-policy lock');
  await f.db.query('COMMIT');
 }finally{await f.db.query('ROLLBACK');}
 const stale=await attempt;
 assert.equal(stale.status,503);assert.equal(JSON.parse(stale.body).error,'account_economy_profile_mismatch');
 assert.equal((await call('me',demo,firstGate,legacy.session)).status,200);
 await demo.lab.stop();
 await assert.rejects(start(f),{message:'account_economy_profile_mismatch'});
 const acl=(await f.db.query(`SELECT
  has_table_privilege('snake_runtime','snake_lab.account_economy_config_v1','SELECT') AS read,
  has_table_privilege('snake_runtime','snake_lab.account_economy_config_v1','UPDATE') AS write`)).rows[0];
 assert.deepEqual(acl,{read:false,write:false});


 const release=await start(f,{accountEconomyProfile:'public-v1',seconds:2});const gate=await release.gate();
 const retained=await auth('login','PrevDemoProfileQA',release,gate);
 assert.equal(retained.data.balance,40);
 assert.deepEqual(retained.data.inventory,['mint']);assert.equal(retained.data.equipped,'mint');
 const newcomer=await auth('register','NewZeroReleaseQA',release,gate);
 assert.equal(newcomer.data.balance,0);
 assert.equal(newcomer.data.equipped,null);
 assert.deepEqual(newcomer.data.inventory,[]);
 const refused=await buy(release,gate,newcomer);
 assert.equal(refused.status,409);
 assert.equal(JSON.parse(refused.body).error,'insufficient_coins');
 const readAudit=async()=> (await f.db.query(`SELECT
  (SELECT array_agg(balance ORDER BY id) FROM snake_lab.players) AS balances,
  (SELECT array_agg(delta ORDER BY account_id) FROM snake_lab.account_event WHERE event_key='starter') AS starter,
  (SELECT count(*)::int FROM snake_lab.owned_cosmetic) AS owned`)).rows[0];
 assert.deepEqual(await readAudit(),{balances:[40,0],starter:[100,0],owned:1});

 const getGameHeaders=session=>({cookie:gate+'; '+session,'x-snake-protocol':'1',origin:f.origin});
 const joins=[];
 for(const user of [newcomer,retained]){
  const headers=getGameHeaders(user.session);
  const x=await release.call('/room',{headers,body:joins.length?{code:joins[0].s.room,nick:'Second'}:
   {mode:'timed',arena:'ice',nick:'First'}});
  assert.equal(x.status,201);
  const s=JSON.parse(x.body);const path='/room/'+s.room;
  joins.push({s,path,headers:{...headers,authorization:'Bearer '+s.token}});
 }
 const pairs=await Promise.all(joins.map(user=>release.raw(user.path+'/stream',{headers:user.headers})));
 const streams=pairs.map(follow);
 const owner=joins[0];
 assert.equal((await release.call(owner.path+'/start-round',{headers:owner.headers,body:{}})).status,200);
 const finals=await Promise.all(streams.map(w=>w.phase('finished')));
 assert.deepEqual(finals[0].round,finals[1].round);
 for(const r of pairs)r.destroy();
 const catalog=expected=>async()=>{
  for(let i=0;i<70;i++){
   const now=await readAudit();if(JSON.stringify(now.balances)===JSON.stringify(expected))return now;
   await delay(50);
  }
  return readAudit();
 };
 assert.deepEqual(await catalog([50,10])(),{balances:[50,10],starter:[100,0],owned:1});
 await release.lab.stop();
 await assert.rejects(start(f,{accountEconomyProfile:'demo-v1'}),{message:'account_economy_profile_mismatch'});
 await f.db.query("UPDATE snake_lab.account_economy_config_v1 SET profile='demo-v1'");

 const restarted=await start(f,{accountEconomyProfile:'demo-v1'});const oldGate=await restarted.gate();
 assert.equal((await auth('login','NewZeroReleaseQA',restarted,oldGate)).data.balance,10);
 assert.deepEqual(await readAudit(),{balances:[50,10],starter:[100,0],owned:1});
});
