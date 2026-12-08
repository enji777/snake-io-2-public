import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {cp,mkdtemp,readFile,rm,access} from 'node:fs/promises';
import {constants} from 'node:fs';
import {DatabaseSync,backup as backupSQLite} from 'node:sqlite';
import {execFile as childExec} from 'node:child_process';
import {promisify} from 'node:util';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import EmbeddedPostgres from 'embedded-postgres';
import {Pool} from 'pg';
import {makeUnifiedServer} from '../../server.mjs';
import {createAccounts} from '../accounts.mjs';
import {migrateSQLiteSnapshot} from './migrate-local.mjs';
import {makePostgresAccounts} from './postgres-accounts.mjs';
import {canonicalFinal,DAILY_REWARD_POLICY} from '../match-final.mjs';
import {allocateDailyReward,rewardUtcDay} from '../economy-policy.mjs';
import {makeMatchStore} from './match-store.mjs';

const schema=await readFile(new URL('./schema.sql',import.meta.url),'utf8');

async function availablePort(){
 const listener=createServer();
 listener.listen(0,'127.0.0.1');await once(listener,'listening');
 const port=listener.address().port;
 await new Promise((ok,no)=>listener.close(e=>e?no(e):ok()));
 return port;
}

async function makeLab(t,{seed=true,schemas=true}={}){
 const dir=await mkdtemp(join(tmpdir(),'snake-pg-lab-'));
 const stops=[];
 t.after(async()=>{
  for(const stop of stops.reverse())await stop();
  await rm(dir,{recursive:true,force:true});
 });
 const password=randomBytes(24).toString('hex');
 const opts=async databaseDir=>({
   databaseDir,user:'snakeqa',password,port:await availablePort(),persistent:true,
   authMethod:'scram-sha-256',initdbFlags:['--locale=C','--encoding=UTF8'],
   postgresFlags:['-c','listen_addresses=127.0.0.1','-c','unix_socket_directories=',
    '-c','fsync=on','-c','synchronous_commit=on'],
   onLog:()=>{},onError:console.error
 });
 const start=async (databaseDir,init)=>{
   const settings=await opts(databaseDir);
   const pg=new EmbeddedPostgres(settings);
   if(init)await pg.initialise();
   await pg.start();
   const users=[];
   let stopped=false;
   const stop=async()=>{
    if(stopped)return;
    stopped=true;
    await Promise.allSettled(users.map(c=>c.end()));
    await pg.stop();
   };
   stops.push(stop);
   const client=async()=>{
    const c=pg.getPgClient('postgres','127.0.0.1');users.push(c);await c.connect();
    await c.query("SET statement_timeout='5s'");
    return c;
   };
   const pool=(credentials={})=>new Pool({host:'127.0.0.1',port:settings.port,user:settings.user,password:settings.password,...credentials,database:'postgres',
      max:5,statement_timeout:5000,connectionTimeoutMillis:4000});
   const tool=async(binary,args)=>{
    const bin=join(process.env.SNAKE_PG_BIN_DIR,binary);
    await access(bin,constants.X_OK);
    return promisify(childExec)(bin,['--host=127.0.0.1','--port='+settings.port,'--username='+settings.user,'--dbname=postgres','--no-password',...args],{
     env:{...process.env,PGPASSWORD:settings.password},timeout:15000
    });
   };
   return {client,pool,stop,tool};
 };
 const db=join(dir,'source');
 const started=await start(db,true);
 const initial=await started.client();
 if(schemas)await initial.query(schema);
 if(seed)await initial.query('INSERT INTO snake_lab.players VALUES (1,100),(2,100),(3,100)');
 return {...started,initial,backup:async ()=>{
  await started.stop();
  const copy=join(dir,'restored');
  await cp(db,copy,{recursive:true});
  return start(copy,false);
 }};
}
const queryValue=async(c,sql,args=[])=>Object.values((await c.query(sql,args)).rows[0])[0];
const payload=(ids,arena='ice')=>JSON.stringify({arena,cause:'time',ranking:ids.map((n,i)=>({
 id:'seat'+n,nick:'Synthetic '+n,score:ids.length-i,rank:i+1
})),awards:ids.map(userId=>({userId,coins:10,seat:'seat'+userId}))});
const record=(c,id,value)=>queryValue(c,'SELECT snake_lab.record_match($1,$2)',[id,value]);
const settle=(c,id)=>queryValue(c,'SELECT snake_lab.settle_match($1)',[id]);
const next=c=>queryValue(c,'SELECT snake_lab.settle_next()');
const balances=async c=>(await c.query('SELECT balance FROM snake_lab.players ORDER BY id')).rows.map(r=>r.balance);
async function waitForBlock(inspector,blocked){
 const pid=blocked.processID;
 for(let i=0;i<60;i++){
  if(await queryValue(inspector,'SELECT cardinality(pg_blocking_pids($1))>0',[pid]))return;
  await delay(20);
 }
 assert.fail('expected a real lock wait on the second connection');
}

test('independent PostgreSQL connections deliver the same match exactly once',async t=>{
 const lab=await makeLab(t),reader=lab.initial,a=await lab.client(),b=await lab.client();
 assert.notEqual(a.processID,b.processID);
 const version=await queryValue(reader,'SHOW server_version');t.diagnostic('Native PostgreSQL '+version);
 const id='match-twice-01',match={matchId:id,...JSON.parse(payload([2,1]))};
 const body=canonicalFinal(match);
 const store=makeMatchStore(reader);
 assert.equal(await store.record(match),true);
 assert.equal(await store.record({...match,awards:[...match.awards].reverse()}),false);
 assert.equal(await queryValue(reader,'SELECT payload FROM snake_lab.match_receipts WHERE match_id=$1',[id]),body);
 assert.equal(await record(reader,id,body),false);
 await assert.rejects(store.record({...match,arena:'night'}),/match_final_conflict/);
 await a.query('BEGIN');
 assert.equal(await settle(a,id),true);
 const parallel=settle(b,id);parallel.catch(()=>{});
 try{
  await waitForBlock(reader,b);
  assert.deepEqual(await balances(reader),[100,100,100]);
 }finally{await a.query('COMMIT');}
 assert.equal(await parallel,false);
 assert.equal(await record(reader,id,body),false);
 assert.deepEqual(await balances(reader),[110,110,100]);
 assert.equal(await queryValue(reader,'SELECT count(*)::int FROM snake_lab.match_ledger'),2);
 assert.equal(await queryValue(reader,'SELECT count(*)::int FROM snake_lab.match_history'),2);
});


test('QA-07: twenty independent PostgreSQL connections replay and settle the same final',async t=>{
 const lab=await makeLab(t);
 const clients=await Promise.all(Array.from({length:20},()=>lab.client()));
 assert.equal(new Set(clients.map(c=>c.processID)).size,20);
 const id='match-owned-native-replay20',value=payload([1,2]);
 const recorded=await Promise.all(clients.map(c=>record(c,id,value)));
 assert.equal(recorded.filter(x=>x===true).length,1);assert.equal(recorded.filter(x=>x===false).length,19);
 const settled=await Promise.all(clients.map(c=>settle(c,id)));
 assert.equal(settled.filter(x=>x===true).length,1);assert.equal(settled.filter(x=>x===false).length,19);
 assert.deepEqual(await balances(lab.initial),[110,110,100]);
 assert.equal(await queryValue(lab.initial,'SELECT count(*)::int FROM snake_lab.match_receipts'),1);
 assert.equal(await queryValue(lab.initial,'SELECT count(*)::int FROM snake_lab.match_ledger'),2);
 assert.equal(await queryValue(lab.initial,'SELECT count(*)::int FROM snake_lab.match_history'),2);
});

test('overlapping matches lock shared wallets in the same order and queue workers skip locked jobs',async t=>{
 const lab=await makeLab(t),reader=lab.initial,a=await lab.client(),b=await lab.client();
 const first='overlap-first-01',second='overlap-second-01';
 assert.equal(await record(reader,first,payload([2,1])),true);
 assert.equal(await record(reader,second,payload([1,2,3])),true);
 await a.query('BEGIN');
 assert.equal(await next(a),first);
 const parallel=next(b);parallel.catch(()=>{});
 try{
  // Worker B passed the first receipt lock and is now waiting on a shared wallet.
  await waitForBlock(reader,b);
  assert.deepEqual(await balances(reader),[100,100,100]);
 }finally{await a.query('COMMIT');}
 assert.equal(await parallel,second);
 assert.equal(await next(reader),null);
 assert.deepEqual(await balances(reader),[120,120,110]);
 const rows=(await reader.query('SELECT player_id::int,rank::int,score::int FROM snake_lab.match_history WHERE match_id=$1 ORDER BY player_id',[first])).rows;
 assert.deepEqual(rows,[{player_id:1,rank:2,score:1},{player_id:2,rank:1,score:2}]);
 assert.equal(await queryValue(reader,'SELECT count(*)::int FROM snake_lab.match_history'),5);
});

test('a failed transaction rolls back every balance and keeps the receipt pending',async t=>{
 const lab=await makeLab(t),c=lab.initial,id='rollback-match-01';
 assert.equal(await record(c,id,payload([1,4])),true);
 await assert.rejects(settle(c,id),/unknown_account/);
 assert.deepEqual(await balances(c),[100,100,100]);
 assert.equal(await queryValue(c,'SELECT count(*)::int FROM snake_lab.match_history'),0);
 assert.equal(await queryValue(c,'SELECT count(*)::int FROM snake_lab.match_receipts WHERE settled_at IS NULL'),1);
 await c.query('INSERT INTO snake_lab.players VALUES(4,100)');
 assert.equal(await next(c),id);
 assert.deepEqual(await balances(c),[110,100,100,110]);
});

test('a killed settlement connection rolls back; a new worker credits the receipt once',async t=>{
 const lab=await makeLab(t),reader=lab.initial,worker=await lab.client();
 const id='backend-stop-01';
 await record(reader,id,payload([1,2]));
 await worker.query('BEGIN');
 assert.equal(await settle(worker,id),true);
 assert.deepEqual(await balances(reader),[100,100,100]);
 const ended=new Promise(resolve=>{
  worker.once('error',error=>resolve(error.code));
 });
 assert.equal(await queryValue(reader,'SELECT pg_terminate_backend($1)',[worker.processID]),true);
 assert.equal(await ended,'57P01');
 const newWorker=makeMatchStore(await lab.client());
 assert.equal(await newWorker.next(),id);
 assert.equal(await newWorker.next(),null);
 assert.deepEqual(await balances(reader),[110,110,100]);
 assert.equal(await queryValue(reader,'SELECT count(*)::int FROM snake_lab.match_ledger'),2);
});

test('a consistent cold backup restores the queued final and drains it exactly once',async t=>{
 const lab=await makeLab(t),id='backup-match-01';
 await record(lab.initial,id,payload([1,3]));
 const reopened=await lab.backup(),a=await reopened.client(),b=await reopened.client();
 assert.deepEqual(await balances(a),[100,100,100]);
 const race=await Promise.all([makeMatchStore(a).next(),makeMatchStore(b).next()]);
 assert.deepEqual(race.filter(Boolean),[id]);
 assert.equal(await next(a),null);
 assert.deepEqual(await balances(b),[110,100,110]);
 assert.equal(await queryValue(b,'SELECT count(*)::int FROM snake_lab.match_history WHERE match_id=$1',[id]),2);
 assert.equal(await queryValue(b,'SELECT count(*)::int FROM snake_lab.match_receipts WHERE settled_at IS NULL'),0);
});

test('one broken queued result does not block the rest of the queue',async t=>{
 const lab=await makeLab(t),c=lab.initial;
 await record(c,'queue-broken-001',payload([1,4]));
 await record(c,'queue-healthy-001',payload([1,2]));
 assert.equal(await next(c),'');
 assert.equal(await next(c),'queue-healthy-001');
 assert.equal(await next(c),null);
 assert.deepEqual(await balances(c),[110,110,100]);
 assert.equal(await queryValue(c,"SELECT attempts FROM snake_lab.match_receipts WHERE match_id='queue-broken-001'"),1);
});

test('PostgreSQL registration rejects five characters and permits signing in with exactly six',async t=>{
 const lab=await makeLab(t,{seed:false});
 await lab.initial.query(await readFile(new URL('./account-schema.sql',import.meta.url),'utf8'));
 const rolePassword=randomBytes(24).toString('hex');
 await lab.initial.query("CREATE ROLE snake_runtime NOINHERIT LOGIN PASSWORD '"+rolePassword+"'");
 await lab.initial.query(await readFile(new URL('./runtime-grants.sql',import.meta.url),'utf8'));
 const app=makeUnifiedServer({accounts:makePostgresAccounts(lab.pool({user:'snake_runtime',password:rolePassword}))});
 app.listen(0,'127.0.0.1');await once(app,'listening');
 try{
  const http=(path,data,cookie)=>fetch('http://127.0.0.1:'+app.address().port+'/api/account/'+path,
   {method:data?'POST':'GET',headers:{...(data?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},
    body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(6000)});
  const username='Six_Character_Postgres',password='Sn4k-p';
  const short=await http('register',{username,password:password.slice(0,5)});
  assert.equal(short.status,400);
  assert.deepEqual(await short.json(),{error:'invalid_credentials_format'});
  assert.equal(short.headers.get('set-cookie'),null);
  const registered=await http('register',{username,password});
  assert.equal(registered.status,201);
  const profile=await registered.json();
  assert.equal(profile.balance,100);
  assert.equal((await http('login',{username,password:'Sn4k-q'})).status,401);
  const login=await http('login',{username,password});
  assert.equal(login.status,200);
  assert.deepEqual(await login.json(),profile);
  const cookie=login.headers.get('set-cookie').split(';',1)[0];
  assert.deepEqual(await (await http('me',null,cookie)).json(),profile);
 }finally{await app.stop();}
});

test('PostgreSQL additive KDF migration tags legacy credentials safely under concurrent login',async t=>{
 const lab=await makeLab(t,{seed:false});
 await lab.initial.query(await readFile(new URL('./account-schema.sql',import.meta.url),'utf8'));
 await lab.initial.query('ALTER TABLE snake_lab.account_profile DROP COLUMN password_kdf');
 const rolePassword=randomBytes(24).toString('hex');
 await lab.initial.query("CREATE ROLE snake_runtime NOINHERIT LOGIN PASSWORD '"+rolePassword+"'");
 const baselineGrant=(await readFile(new URL('./runtime-grants.sql',import.meta.url),'utf8'))
  .replace('UPDATE(equipped,password_kdf,auth_epoch)','UPDATE(equipped,auth_epoch)');
 await lab.initial.query(baselineGrant);
 const password='🗝'.repeat(6);
 const salt='179fe353cd49ea712b7a05f32610a6a4';
 const {scryptSync}=await import('node:crypto');
 const verifier=scryptSync(password,Buffer.from(salt,'hex'),64).toString('hex');
 const {PASSWORD_KDF}=await import('../password-kdf.mjs');
 await lab.initial.query('INSERT INTO snake_lab.players(id,balance) VALUES(70,80)');
 await lab.initial.query('INSERT INTO snake_lab.account_profile(id,name,name_key,salt,verifier,created_at) VALUES(70,$1,$2,$3,$4,0)',
  ['Old_Snake','old_snake',salt,verifier]);
 const migration=await readFile(new URL('./password-kdf-v1.sql',import.meta.url),'utf8');
 await lab.initial.query(migration);await lab.initial.query(migration);
 const errors=[];
 const app=makeUnifiedServer({accounts:makePostgresAccounts(lab.pool({user:'snake_runtime',password:rolePassword}),{onError:e=>errors.push(e.message)})});
 app.listen(0,'127.0.0.1');await once(app,'listening');
 try{
  const http=(path,data,cookie)=>fetch('http://127.0.0.1:'+app.address().port+'/api/account/'+path,
   {method:data?'POST':'GET',headers:{...(data?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},
    body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(6000)});
  const data={username:'OLD_SNAKE',password};
  const row=async()=>((await lab.initial.query('SELECT salt,verifier,password_kdf FROM snake_lab.account_profile WHERE id=70')).rows[0]);
  const rejected=await http('login',{...data,password:'totally incorrect password'});
  assert.equal(rejected.status,401);
  assert.deepEqual(await rejected.json(),{error:'invalid_credentials'});
  assert.deepEqual(await row(),{salt,verifier,password_kdf:null});
  const requests=await Promise.all([http('login',data),http('login',data)]);
  for(const response of requests){
   assert.equal(response.status,200);
   const payload={id:70,name:'Old_Snake',balance:80,equipped:null,inventory:[],recentMatches:[]};
   assert.deepEqual(await response.json(),payload);
   assert.deepEqual(await (await http('me',null,response.headers.get('set-cookie').split(';',1)[0])).json(),payload);
  }
  assert.deepEqual(await row(),{salt,verifier,password_kdf:PASSWORD_KDF});
  assert.equal((await http('login',data)).status,200);
  assert.deepEqual(errors,[]);
 }finally{await app.stop();}
});

test('PostgreSQL logout-all checks CSRF and fences an in-flight password verification',async t=>{
 const lab=await makeLab(t,{seed:false});
 await lab.initial.query(await readFile(new URL('./account-schema.sql',import.meta.url),'utf8'));
 await lab.initial.query('ALTER TABLE snake_lab.account_profile DROP COLUMN auth_epoch');
 await lab.initial.query('DROP INDEX snake_lab.login_session_account');
 const rolePassword=randomBytes(24).toString('hex');
 await lab.initial.query("CREATE ROLE snake_runtime NOINHERIT LOGIN PASSWORD '"+rolePassword+"'");
 const baseline=(await readFile(new URL('./runtime-grants.sql',import.meta.url),'utf8'))
  .replace('UPDATE(equipped,password_kdf,auth_epoch)','UPDATE(equipped,password_kdf)');
 await lab.initial.query(baseline);
 const migration=await readFile(new URL('./session-epoch-v1.sql',import.meta.url),'utf8');
 await lab.initial.query(migration);await lab.initial.query(migration);
 const pool=lab.pool({user:'snake_runtime',password:rolePassword});
 const ready=Promise.withResolvers(),release=Promise.withResolvers();
 let arm=false,pending;
 const wrapper={
  query:(...args)=>pool.query(...args),
  connect:async()=>{if(arm){arm=false;ready.resolve();await release.promise;}return pool.connect();},
  end:()=>pool.end()
 };
 const origin='http://127.0.0.1',errors=[];
 const accounts=makePostgresAccounts(wrapper,{sessionRevocationEnabled:true,publicOrigin:origin,onError:e=>errors.push(e.message)});
 const app=makeUnifiedServer({accounts});app.listen(0,'127.0.0.1');await once(app,'listening');
 try{
  assert.equal(await queryValue(pool,'SELECT current_user'), 'snake_runtime');
  assert.equal(await queryValue(pool,"SELECT has_any_column_privilege(current_user,'snake_lab.login_session','UPDATE')"),false);
  await assert.rejects(pool.query('UPDATE snake_lab.login_session SET expires_at=expires_at WHERE false'),e=>e.code==='42501');
  const http=async(path,{data,cookie,headers={}}={})=>{
   const r=await fetch('http://127.0.0.1:'+app.address().port+'/api/account/'+path,
    {method:data===undefined?'GET':'POST',headers:{...(data===undefined?{}:{'content-type':'application/json'}),...(cookie?{cookie}:{}),...headers},
     body:data===undefined?undefined:JSON.stringify(data),signal:AbortSignal.timeout(6000)});
   return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie'),cache:r.headers.get('cache-control')};
  };
  const cookie=x=>x.cookie.split(';',1)[0];
  const creds={username:'Revocation_A',password:'synthetic-local-revocation'};
  const aUser=await http('register',{data:creds});
  const first=cookie(aUser),another=cookie(await http('login',{data:creds}));
  const unrelated=cookie(await http('register',{data:{...creds,username:'Revocation_B'}}));
  const readEpoch=async()=>await queryValue(lab.initial,'SELECT auth_epoch::int FROM snake_lab.account_profile WHERE id=$1',[aUser.data.id]);
  assert.equal(await readEpoch(),0);
  const proof=await http('session-csrf',{cookie:first});
  assert.equal(proof.status,200);assert.equal(proof.cache,'no-store');
  const headers={origin,'x-csrf-token':proof.data.csrfToken};
  assert.equal((await http('logout-all',{data:{},cookie:first,headers:{}})).status,403);
  assert.equal((await http('logout-all',{data:{},cookie:another,headers})).status,403);
  assert.equal((await http('logout-all',{data:{accountId:aUser.data.id},cookie:first,headers})).status,400);
  const seat=await accounts.matchSeat({headers:{cookie:another}});
  assert.equal(await seat(),aUser.data.id);
  // Let the first (requesting-session) DELETE work, and fail only after
  // auth_epoch increments on the second DELETE. Both writes must roll back.
  await lab.initial.query(`CREATE FUNCTION snake_lab.reject_revoke_test() RETURNS trigger LANGUAGE plpgsql AS $$
   BEGIN
    IF EXISTS (SELECT 1 FROM snake_lab.account_profile WHERE id=OLD.account_id AND auth_epoch>0) THEN
     RAISE EXCEPTION 'synthetic-private-log-value';
    END IF;
    RETURN OLD;
   END $$;
   CREATE TRIGGER reject_revoke BEFORE DELETE ON snake_lab.login_session FOR EACH ROW EXECUTE FUNCTION snake_lab.reject_revoke_test();`);
  const failed=await http('logout-all',{data:{},cookie:first,headers});
  assert.equal(failed.status,500);assert.equal(failed.cookie,null);assert.equal(await readEpoch(),0);
  assert.deepEqual(errors,['account_auth_failed']);
  assert.equal((await http('me',{cookie:first})).status,200);
  assert.equal((await http('me',{cookie:another})).status,200);
  await lab.initial.query('DROP TRIGGER reject_revoke ON snake_lab.login_session');

  // Do not guess scrypt duration: transaction connect is reached only after
  // snapshot read and successful verification. Hold that one login outside BEGIN.
  arm=true;
  pending=http('login',{data:creds});
  await Promise.race([ready.promise,pending.then(()=>assert.fail('stale-login gate was not reached')),delay(4000,undefined,{ref:false}).then(()=>assert.fail('stale-login gate timed out'))]);
  const result=await http('logout-all',{data:{},cookie:first,headers});
  assert.equal(result.status,200);assert.match(result.cookie,/Max-Age=0/);
  assert.equal(await readEpoch(),1);
  release.resolve();
  const stale=await pending;
  assert.equal(stale.status,401);assert.equal(stale.cookie,null);
  assert.equal(await seat(),null);
  assert.equal((await http('me',{cookie:first})).status,401);
  assert.equal((await http('me',{cookie:another})).status,401);
  assert.equal((await http('me',{cookie:unrelated})).status,200);
  const fresh=await http('login',{data:creds});
  assert.equal(fresh.status,200);assert.equal(fresh.data.id,aUser.data.id);
 }finally{release.resolve();await pending?.catch(()=>{});await app.stop();}
});

test('the actual game uses PostgreSQL for profiles, match receipts, history and concurrent cosmetic purchases',async t=>{
 const lab=await makeLab(t,{seed:false});
 await lab.initial.query(await readFile(new URL('./account-schema.sql',import.meta.url),'utf8'));
 const password=randomBytes(24).toString('hex');
 await lab.initial.query("CREATE ROLE snake_runtime NOINHERIT LOGIN PASSWORD '"+password+"'");
 await lab.initial.query(await readFile(new URL('./runtime-grants.sql',import.meta.url),'utf8'));
 const creds={user:'snake_runtime',password};
 const probe=lab.pool(creds);
 try{
  await assert.rejects(probe.query('DELETE FROM snake_lab.match_receipts'),e=>e.code==='42501');
  await assert.rejects(probe.query('SELECT snake_lab.settle_match($1)',['not-a-match']),e=>e.code==='42501');
 }finally{await probe.end();}
 const errors=[];
 let app,base;
 const boot=async()=>{
  app=makeUnifiedServer({
   roundOptions:{seconds:.4,countdown:.15},
   accounts:makePostgresAccounts(lab.pool(creds),{onError:e=>errors.push(e.message)}),
   onError:e=>errors.push(e.message)
  });
  app.listen(0,'127.0.0.1');await once(app,'listening');
  base='http://127.0.0.1:'+app.address().port;
 };
 // Explicit finally closes the web server and pool before stopping the test database.
 await boot();
 try{
  const http=(path,{cookie,token,data,method=data===undefined?'GET':'POST'}={})=>
   fetch(base+path,{method,signal:AbortSignal.timeout(6000),
    headers:{...(cookie?{cookie}:{}),...(token?{authorization:'Bearer '+token}:{}),...(data?{'content-type':'application/json'}:{})},
    body:data===undefined?undefined:JSON.stringify(data)});
  const newUser=async username=>{
   const r=await http('/api/account/register',{data:{username,password:'synthetic-local-password-872'}});
   assert.equal(r.status,201);
   assert.match(r.headers.get('set-cookie'),/HttpOnly; SameSite=Strict/);
   return {cookie:r.headers.get('set-cookie').split(';',1)[0],...(await r.json())};
  };
  const alice=await newUser('Lab_Alice'),bob=await newUser('Lab_Bob');
  assert.equal((await http('/api/account/register',{data:{username:'lab_alice',password:'synthetic-local-password-872'}})).status,409);
  const enter=async (user,data)=>{
   const r=await http('/room',{cookie:user.cookie,data});assert.equal(r.status,201);return r.json();
  };
  const a=await enter(alice,{nick:'Один',arena:'ice',mode:'timed'});
  const b=await enter(bob,{nick:'Два',code:a.room});
  const route=op=>'/room/'+a.room+'/'+op;
  const [sa,sb]=await Promise.all([http(route('stream'),{token:a.token}),http(route('stream'),{token:b.token})]);
  assert.equal(sa.status,200);assert.equal(sb.status,200);
  const final=async response=>{
   const reader=response.body.getReader(),decoder=new TextDecoder();let q='';
   try{
    for(;;){
     const end=q.indexOf('\n\n');
     if(end<0){const {value,done}=await reader.read();assert.ok(!done);q+=decoder.decode(value,{stream:true});continue;}
     const e=q.slice(0,end);q=q.slice(end+2);
     if(!e.startsWith('event: snapshot\ndata: '))continue;
     const f=JSON.parse(e.slice(e.indexOf('\ndata: ')+7));if(f.round?.phase==='finished')return f.round.ranking;
    }
   }finally{await reader.cancel();}
  };
  const [s1,s2]=await Promise.all([http(route('start-round'),{method:'POST',token:a.token}),http(route('start-round'),{method:'POST',token:a.token})]);
  assert.deepEqual([s1.status,s2.status].sort(),[200,409]);
  const [results,peer]=await Promise.all([final(sa),final(sb)]);
  assert.deepEqual(results,peer);
  const inspect=async u=>{const r=await http('/api/account/me',{cookie:u.cookie});assert.equal(r.status,200);return r.json();};
  let ap,bp;
  for(let i=0;i<60;i++){
    [ap,bp]=await Promise.all([inspect(alice),inspect(bob)]);
    if(ap.balance===110&&bp.balance===110)break;
    await delay(50);
  }
  assert.equal(ap.balance,110);assert.equal(bp.balance,110);
  assert.equal(ap.recentMatches.length,1);assert.equal(bp.recentMatches.length,1);
  assert.equal(ap.recentMatches[0].rank,results.find(r=>r.id===a.id).rank);
  assert.equal(bp.recentMatches[0].rank,results.find(r=>r.id===b.id).rank);
  const buying={cookie:alice.cookie,data:{itemId:'mint',requestId:'same-buy-request-001',expectedAccount:alice.id,expectedPrice:60}};
  const buy=async x=>{
   const r=await http('/api/account/buy',x);
   return {status:r.status,data:await r.json()};
  };
  assert.deepEqual(await buy({...buying,cookie:bob.cookie}),{status:409,data:{error:'purchase_account_changed'}});
  assert.deepEqual(await buy({...buying,data:{...buying.data,expectedPrice:'60'}}),{status:400,data:{error:'invalid_purchase'}});
  assert.deepEqual(await buy({...buying,data:{...buying.data,expectedPrice:55}}),{status:409,data:{error:'price_changed'}});
  assert.equal((await inspect(alice)).balance,110);
  assert.equal((await inspect(bob)).balance,110);
  const purchases=await Promise.all([http('/api/account/buy',buying),http('/api/account/buy',buying)]);
  assert.ok(purchases.every(r=>r.status===200));
  const outcomes=await Promise.all(purchases.map(r=>r.json()));
  assert.deepEqual(outcomes.map(x=>x.applied).sort(),[false,true]);
  assert.equal((await inspect(alice)).balance,50);
  assert.equal((await inspect(bob)).balance,110);
  assert.deepEqual(await buy({...buying,data:{...buying.data,expectedPrice:55}}),{status:409,data:{error:'purchase_key_conflict'}});
  // Fixture for a purchase made at the old price before the current catalog shipped.
  await lab.initial.query('BEGIN');
  try{
   await lab.initial.query("INSERT INTO snake_lab.owned_cosmetic(account_id,item) VALUES($1,'mint')",[bob.id]);
   await lab.initial.query("INSERT INTO snake_lab.account_event(account_id,event_key,delta,item,time_ms) VALUES($1,'purchase:historical-price-01',-55,'mint',0)",[bob.id]);
   await lab.initial.query('UPDATE snake_lab.players SET balance=balance-55 WHERE id=$1',[bob.id]);
   await lab.initial.query('COMMIT');
  }catch(error){await lab.initial.query('ROLLBACK');throw error;}
  const historical={cookie:bob.cookie,data:{itemId:'mint',requestId:'historical-price-01',expectedAccount:bob.id,expectedPrice:55}};
  const replay=await buy(historical);
  assert.equal(replay.status,200);
  assert.equal(replay.data.applied,false);
  assert.equal(replay.data.balance,55);
  assert.deepEqual(await buy({...historical,data:{...historical.data,expectedPrice:60}}),{status:409,data:{error:'purchase_key_conflict'}});
  assert.equal((await inspect(bob)).balance,55);
  const equip=await http('/api/account/equip',{cookie:alice.cookie,data:{itemId:'mint'}});
  assert.equal((await equip.json()).equipped,'mint');
  const dressed=await enter(alice,{nick:'Косметика',mode:'sandbox',skin:'nebula'});
  const clothes=await http('/room/'+dressed.room+'/stream',{token:dressed.token});
  assert.equal(clothes.status,200);
  const outfitReader=clothes.body.getReader(),outfitDecoder=new TextDecoder();
  let outfit='';
  try{
   while(!outfit.includes('event: snapshot')){const {done,value}=await outfitReader.read();assert.ok(!done);outfit+=outfitDecoder.decode(value,{stream:true});}
   const needle='event: snapshot\ndata: ';
   while(!outfit.slice(outfit.indexOf(needle)+needle.length).includes('\n\n')){
    const {done,value}=await outfitReader.read();assert.ok(!done);outfit+=outfitDecoder.decode(value,{stream:true});
   }
   const frame=JSON.parse(outfit.slice(outfit.indexOf(needle)+needle.length).split('\n\n')[0]);
   assert.equal(frame.players.find(p=>p.id===dressed.id).skin,'mint');
  }finally{await outfitReader.cancel();}
  await app.stop();await boot();
  ap=await inspect(alice);
  assert.equal(ap.balance,50);assert.equal(ap.recentMatches.length,1);assert.equal(ap.equipped,'mint');
  const loggedOut=await http('/api/account/logout',{cookie:alice.cookie,data:{}});
  assert.equal(loggedOut.status,200);
  assert.equal((await http('/api/account/me',{cookie:alice.cookie})).status,401);
  const login=await http('/api/account/login',{data:{username:'LAB_ALICE',password:'synthetic-local-password-872'}});
  assert.equal(login.status,200);
  assert.equal((await login.json()).balance,50);
  const old=await lab.initial.query('SELECT payload FROM snake_lab.match_receipts');
  const facts=JSON.parse(old.rows[0].payload);
  assert.equal(facts.rewardPolicy,DAILY_REWARD_POLICY);
  assert.ok(Number.isSafeInteger(facts.finishedAt)&&facts.finishedAt<=Date.now());
  const admin=makeMatchStore(lab.initial);
  // One authentic online result paid already. Five more trusted synthetic outcomes
  // would normally add 50, but the fifth here hits the daily cap.
  for(let i=0;i<5;i++){
   const id='http-cap-fixture-'+i;
   await admin.record({matchId:id,...JSON.parse(payload([alice.id])),
    rewardPolicy:DAILY_REWARD_POLICY,finishedAt:facts.finishedAt});
   await admin.settle(id);
  }
  const cookie=login.headers.get('set-cookie').split(';',1)[0];
  const capped=await inspect({cookie});
  assert.equal(capped.balance,90);
  assert.equal(capped.recentMatches.length,6);
  assert.equal(capped.recentMatches[0].coins,0);
  assert.equal(capped.recentMatches[0].reason,'daily_cap');
  assert.equal(capped.recentMatches[0].rank,1);
  assert.deepEqual(errors,[]);
 }finally{await app.stop();}
});

test('SQLite snapshot migration and native PostgreSQL dump/restore preserve profile, wallet and receipts',
 {skip:!process.env.SNAKE_PG_BIN_DIR&&'set SNAKE_PG_BIN_DIR to a PostgreSQL tool directory'},
 async t=>{
  const dir=await mkdtemp(join(tmpdir(),'snake-migration-case-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const sourcePath=join(dir,'source.sqlite'),snapshotPath=join(dir,'snapshot.sqlite');
  const sqlite=createAccounts({dbPath:sourcePath});
  const source=makeUnifiedServer({accounts:{...sqlite,drainMatchOutbox:()=>0}});
  source.listen(0,'127.0.0.1');await once(source,'listening');
  // The short credential is a legitimate demo registration and must
  // remain usable after the same persistence boundary as existing ones.
  const shortPassword='Sa6-PG',longPassword='synthetic-migration-password-199';
  const clientFor=s=>{
   const base='http://127.0.0.1:'+s.address().port;
   return (path,cookie,data)=>fetch(base+'/api/account/'+path,{method:data===undefined?'GET':'POST',
    headers:{...(cookie?{cookie}:{}),...(data?{'content-type':'application/json'}:{})},
    body:data===undefined?undefined:JSON.stringify(data),signal:AbortSignal.timeout(6000)});
  };
  let alice,bob,staleCookie,otherCookie,before,otherBefore;
  const authData=n=>({username:n,password:n==='Migration_Alice'?shortPassword:longPassword});
  const receipt=(id,players)=>({matchId:id,...JSON.parse(payload(players))});
  try{
   const src=clientFor(source);
   const register=async name=>{
    const r=await src('register',null,authData(name));assert.equal(r.status,201);
    return {cookie:r.headers.get('set-cookie').split(';',1)[0],...(await r.json())};
   };
   alice=await register('Migration_Alice');bob=await register('Migration_Bob');
   staleCookie=alice.cookie;otherCookie=bob.cookie;
   assert.equal((await src('buy',staleCookie,{itemId:'mint',requestId:'save-buy-request-001'})).status,200);
   assert.equal((await src('equip',staleCookie,{itemId:'mint'})).status,200);
   sqlite.settleMatch(receipt('old-record-001',[alice.id,bob.id]));
   sqlite.enqueueMatch(receipt('pending-record-001',[alice.id]));
   before=await (await src('me',staleCookie)).json();
   otherBefore=await (await src('me',otherCookie)).json();
   assert.equal(before.balance,50);assert.equal(otherBefore.balance,110);
   const consistent=new DatabaseSync(sourcePath,{readOnly:true});
   try{await backupSQLite(consistent,snapshotPath);}finally{consistent.close();}
  }finally{await source.stop();}
  const origin=await makeLab(t,{seed:false});
  await origin.initial.query(await readFile(new URL('./account-schema.sql',import.meta.url),'utf8'));
  const corruptPath=join(dir,'corrupt.sqlite');await cp(snapshotPath,corruptPath);
  const tampered=new DatabaseSync(corruptPath);
  try{tampered.exec('UPDATE accounts SET balance=balance+1');}finally{tampered.close();}
  await assert.rejects(migrateSQLiteSnapshot(corruptPath,origin.initial),/source_balance_mismatch/);
  assert.equal(await queryValue(origin.initial,'SELECT count(*)::int FROM snake_lab.players'),0);
  assert.deepEqual(await migrateSQLiteSnapshot(snapshotPath,origin.initial),{
   accounts:2,cosmetics:1,ledger:5,finals:1,pending:1,sessionsImported:0
  });
  await assert.rejects(migrateSQLiteSnapshot(snapshotPath,origin.initial),/destination_must_be_empty/);
  assert.deepEqual(await balances(origin.initial),[50,110]);
  assert.equal(await queryValue(origin.initial,'SELECT count(*)::int FROM snake_lab.account_profile WHERE password_kdf IS NOT NULL'),2);
  assert.equal(await queryValue(origin.initial,'SELECT count(*)::int FROM snake_lab.match_receipts WHERE settled_at IS NULL'),1);
  assert.equal(await queryValue(origin.initial,'SELECT count(*)::int FROM snake_lab.login_session'),0);
  const file=join(dir,'postgres.backup');
  await origin.tool('pg_dump',['--format=custom','--schema=snake_lab','--no-owner','--no-acl','--file='+file]);
  const restored=await makeLab(t,{seed:false,schemas:false});
  await restored.tool('pg_restore',['--exit-on-error','--single-transaction','--no-owner','--no-acl',file]);
  assert.deepEqual(await balances(restored.initial),[50,110]);
  assert.equal(await queryValue(restored.initial,'SELECT count(*)::int FROM snake_lab.match_receipts WHERE settled_at IS NULL'),1);
  assert.equal(await queryValue(restored.initial,'SELECT count(*)::int FROM snake_lab.owned_cosmetic'),1);
  assert.equal(await queryValue(restored.initial,'SELECT count(*)::int FROM snake_lab.match_history'),2);
  const rolePassword=randomBytes(24).toString('hex');
  await restored.initial.query("CREATE ROLE snake_runtime NOINHERIT LOGIN PASSWORD '"+rolePassword+"'");
  await restored.initial.query(await readFile(new URL('./runtime-grants.sql',import.meta.url),'utf8'));
  const appErrors=[];
  const app=makeUnifiedServer({accounts:makePostgresAccounts(restored.pool({user:'snake_runtime',password:rolePassword}),{onError:e=>appErrors.push(e.message)}),
   onError:e=>appErrors.push(e.message)});
  app.listen(0,'127.0.0.1');await once(app,'listening');
  try{
   const http=clientFor(app);
   assert.equal((await http('me',staleCookie)).status,401);
   assert.equal((await http('me',otherCookie)).status,401);
   const wrong=await http('login',null,{username:'Migration_Alice',password:'Sa6-PX'});
   assert.equal(wrong.status,401);
   assert.equal(wrong.headers.get('set-cookie'),null);
   const oldLogin=await http('login',null,authData('Migration_Bob'));
   assert.equal(oldLogin.status,200);
   const oldFresh=oldLogin.headers.get('set-cookie').split(';',1)[0];
   assert.deepEqual(await (await http('me',oldFresh)).json(),otherBefore);
   const login=await http('login',null,authData('Migration_Alice'));assert.equal(login.status,200);
   const fresh=login.headers.get('set-cookie').split(';',1)[0];
   let current;
   for(let i=0;i<60;i++){
    current=await (await http('me',fresh)).json();
    if(current.balance===60)break;
    await delay(50);
   }
   assert.equal(current.balance,before.balance+10);
   assert.equal(current.equipped,before.equipped);
   assert.deepEqual(current.inventory,before.inventory);
   assert.equal(current.recentMatches.length,2);
   assert.deepEqual(current.recentMatches[1],before.recentMatches[0]);
   assert.equal(current.recentMatches[0].coins,10);
   assert.equal(await queryValue(restored.initial,"SELECT count(*)::int FROM snake_lab.match_ledger WHERE match_id='pending-record-001'"),1);
   assert.equal(await next(restored.initial),null);
   const buy=await http('buy',fresh,{itemId:'mint',requestId:'save-buy-request-001'});
   assert.equal(buy.status,200);
   assert.equal((await buy.json()).applied,false);
   const newcomer=await http('register',null,authData('New_After_Migration'));
   assert.equal((await newcomer.json()).id,3);
   assert.deepEqual(appErrors,[]);
  }finally{await app.stop();}
 });

test('the last daily allowance is awarded once across rooms; late settlement uses original UTC day',async t=>{
 const lab=await makeLab(t),reader=lab.initial,a=await lab.client(),b=await lab.client();
 await Promise.all([a.query("SET TIME ZONE 'America/Los_Angeles'"),b.query("SET TIME ZONE 'Pacific/Kiritimati'")]);
 // Backdate within the actual preceding UTC day to exercise processing after midnight.
 const today=new Date();today.setUTCHours(0,0,0,0);
 const oldFinish=today.getTime()-2000,newFinish=today.getTime()+2000;
 const receipt=(id,ms,coins=10)=>{
  const row=JSON.parse(payload([1]));row.awards[0].coins=coins;
  return {matchId:id,...row,rewardPolicy:DAILY_REWARD_POLICY,finishedAt:ms};
 };
 const store=makeMatchStore(reader);
 const inflated=receipt('inflated-policy-01',oldFinish);
 inflated.awards[0].coins=11;
 assert.throws(()=>store.record(inflated),/invalid_match_final/);
 const {matchId,...inflatedPayload}=inflated;
 await assert.rejects(record(reader,matchId,JSON.stringify(inflatedPayload)),/invalid_match_award/);
 for(let i=0;i<4;i++){
  const id='old-reward-0'+i;
  assert.equal(await store.record(receipt(id,oldFinish)),true);
  assert.equal(await store.settle(id),true);
 }
 // Fixture-only smaller trusted request leaves 2 coins before two regular 10 requests.
 const seed='old-reward-eight';
 assert.equal(await store.record(receipt(seed,oldFinish,8)),true);
 assert.equal(await store.settle(seed),true);
 assert.deepEqual(await balances(reader),[148,100,100]);
 const first='last-day-allowance-01',second='last-day-allowance-02';
 await store.record(receipt(first,oldFinish));await store.record(receipt(second,oldFinish));
 const late=await reader.query("SELECT finish_at<recorded_at AS delayed, (finish_at AT TIME ZONE 'UTC')::date < (recorded_at AT TIME ZONE 'UTC')::date AS crossed FROM snake_lab.match_receipts WHERE match_id=$1",[first]);
 assert.deepEqual(late.rows,[{delayed:true,crossed:true}]);
 await a.query('BEGIN');
 assert.equal(await settle(a,first),true);
 const parallel=settle(b,second);parallel.catch(()=>{});
 try{await waitForBlock(reader,b);}finally{await a.query('COMMIT');}
 assert.equal(await parallel,true);
 assert.equal(await store.record(receipt(second,oldFinish)),false);
 assert.equal(await store.settle(second),false);
 assert.deepEqual(await balances(reader),[150,100,100]);
 const history=await reader.query("SELECT coins,reason,rank::int,score::int FROM snake_lab.match_history WHERE match_id=$1",[second]);
 assert.deepEqual(history.rows,[{coins:0,reason:'daily_cap',rank:1,score:1}]);
 assert.equal(await queryValue(reader,'SELECT count(*)::int FROM snake_lab.match_ledger WHERE match_id=$1',[second]),0);
 await assert.rejects(store.record(receipt(second,newFinish)),/match_final_conflict/);
 const dayAfter='new-day-allowance-01';
 await store.record(receipt(dayAfter,newFinish));assert.equal(await store.settle(dayAfter),true);
 assert.deepEqual(await balances(reader),[160,100,100]);
 const totals=await reader.query("SELECT earned_day::text,sum(coins)::int AS coins FROM snake_lab.match_ledger GROUP BY earned_day ORDER BY earned_day");
 assert.deepEqual(totals.rows,[{earned_day:rewardUtcDay(oldFinish),coins:50},{earned_day:rewardUtcDay(newFinish),coins:10}]);
 const outcome=await reader.query('SELECT match_id AS id,coins,reason FROM snake_lab.match_outcome WHERE match_id IN ($1,$2,$3) ORDER BY match_id',[first,second,dayAfter]);
 const expected=[[first,oldFinish,48],[second,oldFinish,50],[dayAfter,newFinish,0]].map(([id,finishedAt,alreadyCredited])=>{
  const {coins,reason}=allocateDailyReward({finishedAt,requestedCoins:10,alreadyCredited});
  return {id,coins,reason};
 });
 assert.deepEqual(expected.map(row=>row.coins),[2,0,10]);
 assert.deepEqual(outcome.rows,expected);
});

test('owned optional explicit receipt fence skips blocked work without changing ordinary payout',async t=>{
 const lab=await makeLab(t), owner=lab.initial, worker=await lab.client(), inspector=await lab.client(), direct=await lab.client();
 await owner.query('CREATE ROLE snake_runtime NOLOGIN; REVOKE ALL ON SCHEMA snake_lab FROM PUBLIC; GRANT USAGE ON SCHEMA snake_lab TO snake_runtime; REVOKE ALL ON FUNCTION snake_lab.settle_next() FROM PUBLIC; GRANT EXECUTE ON FUNCTION snake_lab.settle_next() TO snake_runtime;');
 const blocked='ops-fence-blocked-01', open='ops-fence-open-01', delayed='ops-fence-delayed-01';
 assert.equal(await record(owner,blocked,payload([1])),true);
 const original=await queryValue(owner,'SELECT payload FROM snake_lab.match_receipts WHERE match_id=$1',[blocked]);
 await owner.query(await readFile(new URL('./ops-explicit-block-v1.sql',import.meta.url),'utf8'));
 const sql="UPDATE snake_lab.match_receipts SET ops_block_reason='invariant_review',ops_block_generation=1 WHERE match_id=$1";
 await owner.query('BEGIN');
 await owner.query(sql,[blocked]);
 const waiting=settle(direct,blocked);
 await waitForBlock(inspector,direct);
 assert.equal(await record(inspector,open,payload([2])),true);
 await worker.query('SET ROLE snake_runtime');
 assert.equal(await next(worker),open); // Current head is locked by the block transaction.
 await owner.query('COMMIT');
 assert.equal(await waiting,false); // Waiting direct call rechecks the committed receipt fence.
 assert.equal(await next(worker),null); // Now visible, still not eligible.
 assert.equal(await settle(owner,blocked),false); // Direct supported entry cannot bypass the fence.
 assert.deepEqual(await balances(inspector),[100,110,100]);
 assert.deepEqual((await inspector.query('SELECT match_id FROM snake_lab.match_ledger ORDER BY match_id')).rows.map(x=>x.match_id),[open]);
 assert.equal(await queryValue(inspector,'SELECT payload FROM snake_lab.match_receipts WHERE match_id=$1',[blocked]),original);
 await assert.rejects(worker.query('SELECT snake_lab.settle_match_owned_core_v1($1)',[blocked]),{code:'42501'});
 await assert.rejects(worker.query('UPDATE snake_lab.match_receipts SET ops_block_reason=NULL WHERE match_id=$1',[blocked]),{code:'42501'});
 await assert.rejects(owner.query(sql,[open]),{code:'23514'}); // Already paid cannot be blocked.
 assert.equal(await record(owner,delayed,payload([3])),true);
 // Old review-by-attempts is not an explicit block and still gets ordinary settlement.
 await owner.query('UPDATE snake_lab.match_receipts SET attempts=3 WHERE match_id=$1',[delayed]);
 assert.equal(await next(worker),delayed);
 assert.deepEqual(await balances(inspector),[100,110,110]);
 const summary=(await worker.query('SELECT * FROM snake_lab.ops_explicit_block_counts_v1()')).rows[0];
 assert.deepEqual(summary,{dependencyReview:0,invariantReview:1,complete:true});
 assert.equal(await next(worker),null);
});

test('owned reviewed retry requeues one exact game receipt with atomic audit and no direct payout',async t=>{
 const lab=await makeLab(t), owner=lab.initial, worker=await lab.client();
 await owner.query(`CREATE ROLE snake_runtime NOLOGIN;
  CREATE ROLE snake_ops_retry_owner NOLOGIN NOINHERIT;
  CREATE ROLE snake_ops_retry_caller NOLOGIN NOINHERIT;
  REVOKE ALL ON SCHEMA snake_lab FROM PUBLIC; GRANT USAGE ON SCHEMA snake_lab TO snake_runtime;
  REVOKE ALL ON FUNCTION snake_lab.settle_next() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION snake_lab.settle_next() TO snake_runtime;`);
 for(const name of ['ops-explicit-block-v1.sql','ops-reviewed-retry-v1.sql']){
  await owner.query(await readFile(new URL('./'+name,import.meta.url),'utf8'));
 }
 const password=randomBytes(24).toString('hex');
 for(const name of ['ops_one','ops_two']){
  await owner.query(`CREATE ROLE ${name} LOGIN PASSWORD '${password}'; GRANT snake_ops_retry_caller TO ${name};`);
 }
 const pools=['ops_one','ops_two'].map(user=>lab.pool({user,password}));
 const [one,two]=await Promise.all(pools.map(p=>p.connect()));
 try{
 await owner.query("INSERT INTO snake_lab.ops_retry_actor_v1 VALUES ('ops_one',true),('ops_two',true)");
 const m='reviewed-dependency-01', invariant='reviewed-invariant-02', stale='reviewed-expired-03', no='not-reviewed-dependency-04';
 const op='11111111-2222-4333-8444-555555555555',op2='22222222-2222-4333-8444-555555555555';
 const prepare=async(id,uid,reason,clearance=true,valid=true)=>{
  await record(owner,id,payload([uid]));
  await owner.query('UPDATE snake_lab.match_receipts SET attempts=4,ops_block_generation=1,ops_block_reason=$2 WHERE match_id=$1',[id,reason]);
  if(clearance)await owner.query(`INSERT INTO snake_lab.ops_retry_clearance_v1
   VALUES($1,1,clock_timestamp()+make_interval(secs=>$2))`,[id,valid?60:-60]);
 };
 await prepare(m,1,'dependency_review');
 await prepare(invariant,2,'invariant_review');
 await prepare(stale,2,'dependency_review',true,false);
 await prepare(no,3,'dependency_review',false);
 const cmd=(c,key=op,id=m,g=1)=>queryValue(c,'SELECT snake_lab.ops_retry_reviewed_v1($1,$2,$3)',[key,id,g]);
 const read=(c,key=op,id=m,g=1)=>queryValue(c,'SELECT snake_lab.ops_retry_readback_v1($1,$2,$3)',[key,id,g]);
 const audits=()=>queryValue(owner,'SELECT count(*)::int FROM snake_lab.ops_retry_audit_v1');
 for(const id of [invariant,stale,no])assert.equal(await cmd(one,op,id),null);
 assert.equal(await cmd(one,op,m,2),null);
 await worker.query('SET ROLE snake_runtime');
 await assert.rejects(cmd(worker),{code:'42501'});
 await assert.rejects(one.query('SELECT balance FROM snake_lab.players'),{code:'42501'});
 await assert.rejects(one.query('SELECT payload FROM snake_lab.match_receipts'),{code:'42501'});
 await assert.rejects(one.query('UPDATE snake_lab.ops_retry_clearance_v1 SET expires_at=clock_timestamp()'),{code:'42501'});
 assert.equal(await audits(),0);
 await owner.query(`CREATE FUNCTION snake_lab.qa_deny_retry_audit() RETURNS trigger LANGUAGE plpgsql
  AS $$ BEGIN RAISE EXCEPTION 'fixture audit rejection'; END $$;
  CREATE TRIGGER qa_deny_retry_audit BEFORE INSERT ON snake_lab.ops_retry_audit_v1
  FOR EACH ROW EXECUTE FUNCTION snake_lab.qa_deny_retry_audit();`);
 await assert.rejects(cmd(one),{message:'fixture audit rejection'});
 assert.equal(await queryValue(owner,'SELECT ops_block_reason FROM snake_lab.match_receipts WHERE match_id=$1',[m]),'dependency_review');
 assert.equal(await audits(),0);
 await owner.query('DROP TRIGGER qa_deny_retry_audit ON snake_lab.ops_retry_audit_v1');
 await one.query('BEGIN');
 const accepted=await cmd(one);
 assert.ok(accepted instanceof Date);
 const contender=cmd(two,op2);
 await waitForBlock(owner,two);
 assert.equal(await read(one,op2),null);
 assert.equal(await next(worker),null);
 assert.deepEqual(await balances(owner),[100,100,100]);
 await one.query('COMMIT'); // Treat the command return as lost, read it back independently.
 assert.equal(await contender,null);
 const fresh=await pools[0].connect();
 try {
  assert.deepEqual(await read(fresh),accepted);
  assert.deepEqual(await cmd(fresh),accepted);
  assert.equal(await read(fresh,op,m,2),null);
  assert.equal(await cmd(fresh,op,no),null);
 } finally {fresh.release();}
 assert.equal(await audits(),1);
 assert.deepEqual(await balances(owner),[100,100,100]);
 assert.deepEqual((await owner.query('SELECT attempts,settled_at,ops_block_reason,ops_block_generation,payload FROM snake_lab.match_receipts WHERE match_id=$1',[m])).rows[0],
  {attempts:4,settled_at:null,ops_block_reason:null,ops_block_generation:'1',payload:payload([1])});
 assert.equal(await next(worker),m);
 assert.equal(await next(worker),null);
 assert.equal(await queryValue(owner,'SELECT count(*)::int FROM snake_lab.match_ledger'),1);
 assert.deepEqual(await balances(owner),[110,100,100]);
 assert.equal(await cmd(two,op2),null); // A settled receipt never accepts a new operation.
 const {makeOwnedRetryIntent}=await import('../../staging/owned-retry-intent.mjs');
 const bridgeMatch='reviewed-browser-shape-05';
 await prepare(bridgeMatch,3,'dependency_review');
 const origin='https://127.0.0.1:34578';
 const trusted={};
 const bridge=makeOwnedRetryIntent({publicOrigin:origin,authorize:async(principal,scope,target)=>{
  if(principal!==trusted||target.matchId!==bridgeMatch)return null;
  return {scope,actor:'ops_one',session:'disposable-verified-ops-session'};
 },repository:{
  retry:async(actor,job)=>{
   assert.equal(actor,'ops_one');
   assert.ok(await cmd(one,job.operationId,job.matchId,job.generation));
   throw Error('local loss after database acceptance');
  },
  readback:async(actor,job)=>{
   assert.equal(actor,'ops_one');
   return read(one,job.operationId,job.matchId,job.generation);
  }
 }});
 const request={origin,authority:trusted,matchId:bridgeMatch,generation:1,confirmed:true};
 const admission=await bridge.prepare(request);
 assert.equal(admission.state,'prepared');
 const confirmRequest={...request,intent:admission.intent};
 assert.equal((await bridge.confirm(confirmRequest)).state,'unknown');
 assert.equal((await bridge.confirm(confirmRequest)).state,'unknown');
 assert.deepEqual(await balances(owner),[110,100,100]);
 assert.equal((await bridge.readback(confirmRequest)).state,'queued');
 assert.equal(await audits(),2);
 assert.equal(await next(worker),bridgeMatch);
 assert.equal(await next(worker),null);
 assert.deepEqual(await balances(owner),[110,100,110]);
 
 await owner.query("UPDATE snake_lab.ops_retry_actor_v1 SET enabled=false WHERE actor='ops_one'");
 assert.equal(await cmd(one),null); assert.equal(await read(one),null);
 }finally{
  await one.query('ROLLBACK').catch(()=>{});
  for(const c of [one,two])c.release();
  await Promise.all(pools.map(p=>p.end()));
 }
});
