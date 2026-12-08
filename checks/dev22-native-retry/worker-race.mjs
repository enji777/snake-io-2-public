import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,readFile,realpath,rm,stat} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

const OPT='--owned-local-native-worker-race';
const HOST='127.0.0.1';
const U=(n)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const blocked=U(1),settled=U(2),otherScope=U(3),wallet=U(4),op=U(5),distinct=U(6);
const pass=()=>randomBytes(24).toString('hex');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const schema='dev22_retry_fixture';
const epoch=U(30),staleEpoch=U(31);
const roleOptions='NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS';
const runtimeUsers=['dev22_operator','dev22_worker'];
let phase='setup';

async function reserve(){
 const sock=createServer().listen(0,HOST);
 await once(sock,'listening');const port=sock.address().port;
 await new Promise((ok,no)=>sock.close(error=>error?no(error):ok()));return port;
}
const scalar=async(c,query,args=[])=>Object.values((await c.query(query,args)).rows[0])[0];
const retry=async(c,command,event,generation)=>(await c.query(
 `SELECT decision,original_at::text FROM ${schema}.retry_same_event($1::uuid,$2::uuid,$3::bigint)`,
 [command,event,generation])).rows;
const due=async(c)=>(await c.query(`SELECT id FROM ${schema}.worker_due_one()`)).rows.map(x=>x.id);
const deny=async(c,sql)=>assert.rejects(c.query(sql),error=>error?.code==='42501');
const settle=async(c,incarnation=epoch)=>(await c.query(
 `SELECT event_id FROM ${schema}.worker_settle_one($1::uuid)`,[incarnation])).rows.map(x=>x.event_id);
async function snapshot(c){
 return (await c.query(`SELECT
  (SELECT coalesce(json_agg(e ORDER BY e.event_id),'[]'::json) FROM ${schema}.events e) AS events,
  (SELECT coalesce(json_agg(a ORDER BY a.operation_id),'[]'::json) FROM ${schema}.commands a) AS audit,
  (SELECT coalesce(json_agg(p ORDER BY p.event_id),'[]'::json) FROM ${schema}.receipts p) AS receipts,
  (SELECT coalesce(json_agg(l ORDER BY l.event_id),'[]'::json) FROM ${schema}.ledger l) AS ledger,
  (SELECT coalesce(json_agg(w ORDER BY w.wallet),'[]'::json) FROM ${schema}.wallets w) AS wallets,
  (SELECT coalesce(json_agg(a ORDER BY a.scope),'[]'::json) FROM ${schema}.worker_authority a) AS authority`)).rows[0];
}
function moneyUnchanged(a,b){
 for(const key of ['receipts','ledger','wallets'])assert.deepEqual(a[key],b[key]);
}

async function start(){
 assert.equal(process.platform,'linux');
 assert.ok(process.getuid()>0);
 const requirePg=createRequire(new URL('../../accounts/postgres-lab/package.json',import.meta.url));
 const {Client}=requirePg('pg');
 const {default:EmbeddedPostgres}=await import(new URL(
  '../../accounts/postgres-lab/node_modules/embedded-postgres/dist/index.js',import.meta.url));
 const port=await reserve();
 const root=await mkdtemp(join(tmpdir(),'snake-dev22-native-retry-owned-'));
 const data=join(root,'db'),database='dev22_qa_'+randomBytes(6).toString('hex');
 const owner='dev22qa',adminPass=pass(),operatorPass=pass(),workerPass=pass();
 const pg=new EmbeddedPostgres({user:owner,password:adminPass,port,databaseDir:data,persistent:true,
  authMethod:'scram-sha-256',initdbFlags:['--locale=C','--encoding=UTF8'],
  postgresFlags:['-c','listen_addresses=127.0.0.1','-c','unix_socket_directories=',
   '-c','fsync=on','-c','synchronous_commit=on'],onLog:()=>{}});
 const clients=new Set();
 let started=false,cleaning;
 const cleanup=()=>cleaning??=(async()=>{
  const closes=await Promise.allSettled([...clients].map(client=>client.end()));
  if(started)await pg.stop();
  if(closes.some(closed=>closed.status!=='fulfilled'))throw Error('owned_fixture_close_unverified');
  await rm(root,{recursive:true});
 })();
 async function connect(user,password,target=database){
  assert.ok([owner,...runtimeUsers].includes(user));
  assert.ok(target===database||user===owner&&target==='postgres');
  const client=new Client({user,password,database:target,host:HOST,port,ssl:false,
    sslnegotiation:'postgres',replication:'false',options:'-c search_path=pg_catalog -c timezone=UTC',
    statement_timeout:2500,query_timeout:2900,connectionTimeoutMillis:1500});
  client.on('error',()=>{});
  clients.add(client);
  await client.connect();
  const socket=client.connection.stream;
  assert.equal(socket.remoteAddress,HOST);
  assert.equal(socket.localAddress,HOST);
  assert.equal(socket.remotePort,port);
  const {rows:[row]}=await client.query(`SELECT current_user AS role,session_user AS session,
    current_database() AS database,pg_backend_pid() AS backend,
    current_setting('server_version_num') AS version,current_setting('fsync') AS fsync,
    current_setting('synchronous_commit') AS synchronous`);
  assert.equal(row.role,user);
  assert.equal(row.session,user);
  assert.equal(row.database,target);
  assert.equal(row.version,'170012');
  assert.equal(row.fsync,'on');
  assert.equal(row.synchronous,'on');
  assert.equal(row.backend,client.processID);
  const parent=(await readFile('/proc/'+row.backend+'/status','utf8')).match(/^PPid:\s+(\d+)$/m);
  assert.equal(Number(parent?.[1]),pg.process.pid);
  return client;
 }
 try{
  phase='owned_native_fixture';
  await pg.initialise();
  await pg.start();
  started=true;
  const pid=pg.process.pid;
  const meta=await stat(root);
  assert.ok(meta.isDirectory()&&meta.uid===process.getuid()&&(meta.mode&0o077)===0);
  assert.equal(await realpath(data),data);
  const lines=(await readFile(join(data,'postmaster.pid'),'utf8')).split('\n');
  assert.deepEqual([lines[0],lines[1],lines[3],lines[4],lines[5]],[String(pid),data,String(port),'',HOST]);
  const parent=(await readFile('/proc/'+pid+'/status','utf8')).match(/^PPid:\s+(\d+)$/m);
  assert.equal(Number(parent?.[1]),process.pid);
  const bootstrap=await connect(owner,adminPass,'postgres');
  assert.match(database,/^dev22_qa_[a-f0-9]{12}$/);
  await bootstrap.query('CREATE DATABASE '+database);
  for(const role of ['dev22_retry_definer','dev22_worker_definer'])
   await bootstrap.query('CREATE ROLE '+role+' NOLOGIN '+roleOptions);
  for(const [role,password] of [['dev22_operator',operatorPass],['dev22_worker',workerPass]])
   await bootstrap.query('CREATE ROLE '+role+' LOGIN '+roleOptions+" PASSWORD '"+password+"'");
  await bootstrap.query('REVOKE CONNECT ON DATABASE postgres,template1,'+database+' FROM PUBLIC');
  await bootstrap.query('GRANT CONNECT ON DATABASE '+database+' TO dev22_operator,dev22_worker');
  const admin=await connect(owner,adminPass);
  assert.equal(await scalar(admin,"SELECT to_regnamespace('snake_lab') IS NULL"),true);
  for(const name of ['fixture.sql','worker-settlement.sql'])
   await admin.query(await readFile(new URL(name,import.meta.url),'utf8'));
  await admin.query(`INSERT INTO ${schema}.worker_authority VALUES ('alpha','dev22_worker',$1,true)`,[epoch]);
  await admin.query(`INSERT INTO ${schema}.operator_scope VALUES ('dev22_operator','alpha')`);
  for(const [scope,id,generation,retryableDone] of [['alpha',blocked,7,false],['alpha',settled,3,true],['beta',otherScope,7,false]]){
   const b=Buffer.from([1,0,31,255,generation]);
   await admin.query(`INSERT INTO ${schema}.events
     VALUES($1,$2,$3,$4,17,'synthetic-rule-v1',clock_timestamp()-interval '10 minutes',
      clock_timestamp()-interval '3 minutes', clock_timestamp()-interval '2 minutes',
      CASE WHEN NOT $6::boolean THEN 'final_integrity_conflict' END,
      CASE WHEN NOT $6::boolean THEN clock_timestamp()-interval '2 minutes' END,
      $5,CASE WHEN $6::boolean THEN clock_timestamp()-interval '1 minute' END)`,
     [scope,id,b,hash(b),generation,retryableDone]);
  }
  await admin.query(`INSERT INTO ${schema}.wallets VALUES('alpha',$1,123)`,[wallet]);
  await admin.query(`INSERT INTO ${schema}.receipts VALUES('alpha',$1,$2)`,[settled,Buffer.from([4,0,30,255])]);
  await admin.query(`INSERT INTO ${schema}.ledger VALUES('alpha',$1,$2,10)`,[settled,wallet]);
  const a=await connect('dev22_operator',operatorPass),b=await connect('dev22_operator',operatorPass);
  const w1=await connect('dev22_worker',workerPass),w2=await connect('dev22_worker',workerPass);
  const initial=await snapshot(admin);
  assert.equal(initial.audit.length,0);
  assert.equal(initial.events.length,3);
  assert.notEqual(a.processID,b.processID);

  phase='roles_and_pre_retry_visibility';
  assert.equal(new Set([a.processID,b.processID,w1.processID,w2.processID]).size,4);
  for(const c of [a,w1]){
   for(const name of ['events','commands','wallets','receipts','ledger','worker_authority'])
    await deny(c,`SELECT * FROM ${schema}.${name}`);
   await deny(c,`UPDATE ${schema}.events SET payload='irrelevant'`);
   await deny(c,`UPDATE ${schema}.wallets SET balance=balance+1`);
   await deny(c,`UPDATE ${schema}.worker_authority SET active=false`);
  }
  await deny(a,`SELECT * FROM ${schema}.worker_settle_one(NULL)`);
  await deny(w1,`SELECT * FROM ${schema}.retry_same_event(NULL,NULL,1)`);
  assert.deepEqual(await settle(w1),[]);
  assert.deepEqual(await settle(w1,staleEpoch),[]);
  assert.deepEqual(await snapshot(admin),initial);

  phase='concurrent_worker_before_operator_commit';
  await a.query('BEGIN ISOLATION LEVEL READ COMMITTED');
  const accepted=await retry(a,op,blocked,7);
  assert.equal(accepted.length,1);
  assert.equal(accepted[0].decision,'accepted');
  // Command is approved/staged, but another native worker cannot see a due
  // event until this operator transaction commits.
  assert.deepEqual(await settle(w2),[]);
  assert.deepEqual(await snapshot(admin),initial);
  await a.query('COMMIT');
  const queued=await snapshot(admin);
  assert.equal(queued.audit.length,1);
  assert.deepEqual(queued.authority,initial.authority);
  moneyUnchanged(queued,initial);
  assert.deepEqual(await settle(w2,staleEpoch),[]);
  assert.deepEqual(await due(w2),[blocked]);

  async function underWorkerLock(holder,competitor,operator){
   // Third-party observation confirms the target tuple is actually locked
   // inside the native worker transaction, not just logically in flight.
   await assert.rejects(admin.query(`SELECT event_id FROM ${schema}.events
     WHERE scope='alpha' AND event_id=$1 FOR UPDATE NOWAIT`,[blocked]),error=>error?.code==='55P03');
   const [race,repeat,fresh,visible]=await Promise.all([
    settle(competitor),retry(operator,op,blocked,7),retry(a,distinct,blocked,7),snapshot(admin)]);
   assert.deepEqual(race,[]);
   assert.deepEqual(repeat,accepted);
   assert.deepEqual(fresh,[]);
   assert.deepEqual(visible,queued);
   assert.ok(holder!==competitor&&holder.processID!==competitor.processID);
  }
  phase='worker_row_claim_replay_and_disconnect_rollback';
  await w1.query('BEGIN ISOLATION LEVEL READ COMMITTED');
  assert.deepEqual(await settle(w1),[blocked]);
  await underWorkerLock(w1,w2,b);
  // Real native session teardown before COMMIT rolls back the staged
  // receipt, ledger and wallet/terminal mutations, not only the lock.
  await w1.end();
  clients.delete(w1);
  const postRollback=await snapshot(admin);
  assert.deepEqual(postRollback,queued);
  assert.deepEqual(await due(w2),[blocked]);

  phase='once_only_commit_while_retry_and_competing_worker';
  const w3=await connect('dev22_worker',workerPass);
  await w2.query('BEGIN ISOLATION LEVEL READ COMMITTED');
  assert.deepEqual(await settle(w2),[blocked]);
  await underWorkerLock(w2,w3,b);
  let lostReply=false;
  const lost=Symbol('fixture_worker_reply_lost');
  try{await w2.query('COMMIT');throw lost;}
  catch(error){lostReply=error===lost;}
  assert.equal(lostReply,true);
  await w2.end();
  clients.delete(w2);
  const done=await snapshot(admin);
  assert.deepEqual(done.audit,queued.audit);
  assert.deepEqual(done.authority,initial.authority);
  const pick=(data,key)=>data[key].find(row=>row.event_id===blocked);
  const terminal=pick(done,'events');
  assert.ok(terminal.settled_at);
  assert.deepEqual(terminal,{...pick(queued,'events'),settled_at:terminal.settled_at,changed_at:terminal.settled_at});
  assert.deepEqual(done.events.filter(e=>e.event_id!==blocked),queued.events.filter(e=>e.event_id!==blocked));
  assert.equal(done.receipts.length,initial.receipts.length+1);
  assert.equal(done.ledger.length,initial.ledger.length+1);
  assert.deepEqual(done.receipts.filter(e=>e.event_id!==blocked),initial.receipts);
  assert.deepEqual(done.ledger.filter(e=>e.event_id!==blocked),initial.ledger);
  assert.deepEqual(pick(done,'receipts'),{scope:'alpha',event_id:blocked,payload:terminal.payload});
  assert.deepEqual(pick(done,'ledger'),{scope:'alpha',event_id:blocked,wallet,coins:10});
  assert.deepEqual(done.wallets,[{...initial.wallets[0],balance:initial.wallets[0].balance+10}]);

  phase='fresh_native_worker_and_operator_replay';
  const freshWorker=await connect('dev22_worker',workerPass);
  const freshOperator=await connect('dev22_operator',operatorPass);
  assert.deepEqual(await settle(freshWorker),[]);
  assert.deepEqual(await settle(freshWorker,staleEpoch),[]);
  assert.deepEqual(await due(freshWorker),[]);
  assert.deepEqual(await retry(freshOperator,op,blocked,7),accepted);
  assert.deepEqual(await retry(freshOperator,distinct,blocked,7),[]);
  assert.deepEqual(await snapshot(admin),done);
  await cleanup();
  return {scope:'one owned disposable PostgreSQL queue/worker schema; no application worker',
    postgresql:'17.12',syntheticEvents:3,nativeWorkerRowLockObservedTwice:true,
    pendingInvisibleBeforeOperatorCommit:true,competingWorkersAndFreshRetryCannotDoubleSettle:true,
    sameRetryReplayedUnderWorkerLockAndAfterReconnect:true,uncommittedWorkerDisconnectRolledBackWholeSettlement:true,
    lostCommittedWorkerApplicationReplySimulated:true,atomicWorkerSettlements:1,newReceipts:1,newLedgerEntries:1,
    operatorAuditDecisions:1,fixtureWalletCreditedOnce:true,eventPayloadDigestRuleAndAttemptsUnchanged:true,
    staleWorkerEpochIneligibleAndAuthorityUnchanged:true,workingRoleCannotIssueOperatorRetry:true,
    fixtureRolesCannotDirectlyReadOrWriteMoneyOrAuthority:true,ownedFixtureRemoved:true};
 }catch(error){await cleanup();throw error;}
}

if(process.argv.length!==3||process.argv[2]!==OPT){
 console.log(JSON.stringify({status:'skipped',scope:'explicit owned-local-native-worker-race opt-in required'}));
}else{
 try{console.log(JSON.stringify(await start()));}
 catch{console.log(JSON.stringify({status:'unverified',phase}));process.exitCode=1;}
}
