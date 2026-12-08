import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,readFile,realpath,rm,stat} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

const OPT='--owned-local-native-queue-retry';
const HOST='127.0.0.1';
const U=(n)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const blocked=U(1),settled=U(2),otherScope=U(3),wallet=U(4),op=U(5),distinct=U(6);
const pass=()=>randomBytes(24).toString('hex');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const schema='dev22_retry_fixture';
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
const worker=async(c)=>(await c.query(`SELECT id FROM ${schema}.worker_due_one()`)).rows.map(x=>x.id);
const deny=async(c,sql)=>assert.rejects(c.query(sql),error=>error?.code==='42501');
async function snapshot(c){
 return (await c.query(`SELECT
  (SELECT coalesce(json_agg(e ORDER BY e.event_id),'[]'::json) FROM ${schema}.events e) AS events,
  (SELECT coalesce(json_agg(a ORDER BY a.operation_id),'[]'::json) FROM ${schema}.commands a) AS audit,
  (SELECT coalesce(json_agg(p ORDER BY p.event_id),'[]'::json) FROM ${schema}.receipts p) AS receipts,
  (SELECT coalesce(json_agg(l ORDER BY l.event_id),'[]'::json) FROM ${schema}.ledger l) AS ledger,
  (SELECT coalesce(json_agg(w ORDER BY w.wallet),'[]'::json) FROM ${schema}.wallets w) AS wallets`)).rows[0];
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
  await admin.query(await readFile(new URL('./fixture.sql',import.meta.url),'utf8'));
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
  const w=await connect('dev22_worker',workerPass);
  const initial=await snapshot(admin);
  assert.equal(initial.audit.length,0);
  assert.equal(initial.events.length,3);
  assert.notEqual(a.processID,b.processID);

  phase='least_privilege';
  for(const name of ['events','commands','wallets','receipts','ledger','operator_scope'])
   await deny(a,`SELECT * FROM ${schema}.${name}`);
  await deny(a,`UPDATE ${schema}.wallets SET balance=balance+1`);
  await deny(a,`UPDATE ${schema}.events SET blocked_at=NULL`);
  await deny(a,`SELECT * FROM ${schema}.worker_due_one()`);
  await deny(w,`SELECT * FROM ${schema}.retry_same_event(NULL,NULL,1)`);
  await deny(w,`SELECT * FROM ${schema}.ledger`);
  assert.deepEqual(await worker(w),[]);

  phase='stale_scope_settled_denials';
  for(const [event,generation] of [[blocked,6],[blocked,0],[settled,3],[otherScope,7],[U(999),7]])
   assert.deepEqual(await retry(a,distinct,event,generation),[]);
  assert.deepEqual(await snapshot(admin),initial);

  phase='audit_failure_after_staged_update';
  await admin.query(`CREATE FUNCTION ${schema}.reject_staged_fixture_audit() RETURNS trigger
    LANGUAGE plpgsql SET search_path=pg_catalog,${schema},pg_temp AS $f$
    BEGIN
     IF EXISTS(SELECT 1 FROM ${schema}.events e WHERE e.scope=NEW.scope AND e.event_id=NEW.event_id
       AND e.blocked_reason IS NULL AND e.blocked_at IS NULL AND e.changed_at=NEW.acted_at
       AND e.retry_at=NEW.acted_at AND e.settled_at IS NULL)
     THEN RAISE EXCEPTION USING ERRCODE='P0422', MESSAGE='fixture_abort_after_staging'; END IF;
     RETURN NEW;
    END
    $f$;
    CREATE TRIGGER reject_staged_fixture_audit BEFORE INSERT ON ${schema}.commands
      FOR EACH ROW EXECUTE FUNCTION ${schema}.reject_staged_fixture_audit()`);
  await assert.rejects(retry(a,op,blocked,7),error=>error?.code==='P0422');
  assert.deepEqual(await snapshot(admin),initial);
  assert.deepEqual(await worker(w),[]);
  await admin.query(`DROP TRIGGER reject_staged_fixture_audit ON ${schema}.commands`);

  phase='overlapped_same_operation_lock';
  await a.query('BEGIN ISOLATION LEVEL READ COMMITTED');
  const first=await retry(a,op,blocked,7);
  assert.equal(first.length,1);
  assert.equal(first[0].decision,'accepted');
  let done=false;
  const concurrent=retry(b,op,blocked,7).finally(()=>{done=true;});
  concurrent.catch(()=>{});
  let waiting=false;
  for(let i=0;i<65;i++){
   const blocker=await scalar(admin,'SELECT $2::int=ANY(pg_blocking_pids($1::int))',[b.processID,a.processID]);
   if(blocker){waiting=true;break;}
   assert.equal(done,false);
   await delay(12);
  }
  assert.equal(waiting,true);
  assert.deepEqual(await worker(w),[]);

  phase='commit_and_drop_acknowledgement';
  // This is an application-reply loss. PG's own COMMIT response was delivered
  // to the fixture transport; the simulated requester never sees the reply.
  const lost=Symbol('fixture_committed_reply_lost');
  let connectionReplyLost=false;
  try{await a.query('COMMIT');throw lost;}
  catch(error){connectionReplyLost=error===lost;}
  assert.equal(connectionReplyLost,true);
  await a.end();
  clients.delete(a);
  const second=await concurrent;
  assert.deepEqual(second,first);
  assert.deepEqual(await worker(w),[blocked]);

  phase='fresh_connection_exact_replay';
  const after=await snapshot(admin);
  assert.equal(after.audit.length,1);
  const audit=after.audit[0];
  assert.equal(audit.event_id,blocked);
  assert.equal(audit.operation_id,op);
  assert.equal(audit.expected_generation,7);
  const actedAt=second[0].original_at;
  const changed=after.events.find(e=>e.event_id===blocked);
  const previous=initial.events.find(e=>e.event_id===blocked);
  assert.deepEqual(changed,{...previous,blocked_at:null,blocked_reason:null,
   changed_at:audit.acted_at,retry_at:audit.acted_at});
  assert.equal(await scalar(admin,`SELECT acted_at::text FROM ${schema}.commands`),actedAt);
  assert.deepEqual(after.events.filter(e=>e.event_id!==blocked),initial.events.filter(e=>e.event_id!==blocked));
  moneyUnchanged(after,initial);

  const reopened=await connect('dev22_operator',operatorPass);
  assert.deepEqual(await retry(reopened,op,blocked,7),second);
  assert.deepEqual(await retry(reopened,op,blocked,6),[]);
  assert.deepEqual(await retry(reopened,op,settled,3),[]);
  assert.deepEqual(await retry(reopened,op,otherScope,7),[]);
  assert.deepEqual(await retry(reopened,distinct,blocked,7),[]);
  assert.deepEqual(await retry(reopened,distinct,settled,3),[]);
  assert.deepEqual(await snapshot(admin),after);

  phase='new_block_generation_stays_locked';
  // A separate synthetic owner decision creates a new generation of the
  // same block; this is fixture seeding only, not part of operator powers.
  const seeded=await admin.query(`UPDATE ${schema}.events
   SET blocked_reason='final_integrity_conflict',blocked_at=clock_timestamp(),
       changed_at=clock_timestamp(),block_generation=8
   WHERE scope='alpha' AND event_id=$1 AND block_generation=7 AND blocked_at IS NULL`,[blocked]);
  assert.equal(seeded.rowCount,1);
  const reblocked=await snapshot(admin);
  assert.deepEqual(reblocked.audit,after.audit);
  moneyUnchanged(reblocked,initial);
  assert.deepEqual(await retry(reopened,distinct,blocked,7),[]);
  assert.deepEqual(await retry(reopened,op,blocked,8),[]);
  assert.deepEqual(await retry(reopened,op,blocked,7),second);
  assert.deepEqual(await worker(w),[]);
  assert.deepEqual(await snapshot(admin),reblocked);
  await cleanup();
  return {scope:'one owned disposable PostgreSQL schema; no application queue',
    postgresql:'17.12',syntheticEvents:3,nativeBlockingObserved:true,atomicRetryTransitions:1,commandAudits:1,
    operatorTableAndFinancialAccessDenied:true,workerBlockedRowsIneligible:true,
    pendingWorkerEligibleOnlyAfterCommit:true,staleOperationCannotReleaseNewBlockGeneration:true,
    staleGenerationWrongEventPendingSettledForeignScopeDenied:true,
    auditFailureRolledBackStagedRetry:true,simulatedCommittedReplyLoss:true,
    sameCommandFreshConnectionReturnsOriginalDecision:true,financialSnapshotUnchanged:true,ownedFixtureRemoved:true};
 }catch(error){await cleanup();throw error;}
}

if(process.argv.length!==3||process.argv[2]!==OPT){
 console.log(JSON.stringify({status:'skipped',scope:'explicit owned-local-native-queue-retry opt-in required'}));
}else{
 try{console.log(JSON.stringify(await start()));}
 catch{console.log(JSON.stringify({status:'unverified',phase}));process.exitCode=1;}
}
