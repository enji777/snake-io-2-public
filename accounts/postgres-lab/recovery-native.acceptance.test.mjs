import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,readFile,realpath,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import EmbeddedPostgres from 'embedded-postgres';
import {Client} from 'pg';
import {generateRecoveryCodes,recoveryCodeDigest} from '../recovery-code.mjs';
import {makePasswordRecord,PASSWORD_KDF,verifyPasswordRecord} from '../password-kdf.mjs';
import {makeRecoveryService} from '../recovery-service.mjs';
import {makePostgresRecoveryRepository} from './recovery-postgres.mjs';

// Explicit local opt-in only; run after any host performance measurement:
// SNAKE_NATIVE_RECOVERY_FIXTURE=1 node --test recovery-native.acceptance.test.mjs
// No URL, external config, third-party role/DB, load or production restore.
// The old-snapshot subcase copies selected synthetic rows into a separate
// disposable database, not a physical backup/PITR acceptance.
const enabled=process.env.SNAKE_NATIVE_RECOVERY_FIXTURE==='1';
const host='127.0.0.1';
const syntheticAccount=7;
const username='recovery_fixture_seven';
const copyName='snake_recovery_old_snapshot_fixture';
const roleOptions='NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS';
const schemaFiles=['schema.sql','account-schema.sql'];
const recoveryFiles=['runtime-grants.sql','password-kdf-v1.sql','session-epoch-v1.sql','recovery-v1.sql'];
const randomHex=bytes=>randomBytes(bytes).toString('hex');
const newCredential=()=>({salt:randomHex(16),verifier:randomHex(64),kdf:PASSWORD_KDF});
const scalar=async(c,query,args=[])=>Object.values((await c.query(query,args)).rows[0])[0];

async function newLoopbackLab(t){
 const directory=await mkdtemp(join(tmpdir(),'snake-pg-recovery-native-'));
 const data=join(directory,'db');
 const socket=createServer().listen(0,host);
 await once(socket,'listening');
 const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));
 const password=randomHex(24);
 const pg=new EmbeddedPostgres({
  user:'snakeqa',password,port,databaseDir:data,persistent:true,authMethod:'scram-sha-256',
  initdbFlags:['--locale=C','--encoding=UTF8'],
  postgresFlags:['-c','listen_addresses=127.0.0.1','-c','unix_socket_directories=',
   '-c','fsync=on','-c','synchronous_commit=on'],
  onLog:()=>{}
 });
 const clients=new Set();
 let started=false;
 t.after(async()=>{
  await Promise.allSettled([...clients].map(c=>c.end()));
  // If stopping a started test cluster fails, preserve its own directory for
  // diagnosis instead of deleting a directory that may still have a writer.
  if(started)await pg.stop();
  await rm(directory,{force:true,recursive:true});
 });
 await pg.initialise();await pg.start();started=true;
 const exactDataDirectory=await realpath(data);
 const connect=async(database='postgres',role)=>{
  assert.ok(['postgres',copyName].includes(database));
  const client=new Client({host,port,user:'snakeqa',password,database,ssl:false,
   statement_timeout:5000,connectionTimeoutMillis:4000});
  clients.add(client);await client.connect();
  const identity=(await client.query(
   "SELECT host(inet_server_addr()) AS host,inet_server_port() AS port,current_database() AS database,current_setting('data_directory') AS data,current_setting('unix_socket_directories') AS sockets,current_user AS actor,current_setting('server_version_num') AS version"
  )).rows[0];
  assert.equal(identity.host,host);assert.equal(identity.port,port);assert.equal(identity.database,database);
  assert.equal(await realpath(identity.data),exactDataDirectory);assert.equal(identity.sockets,'');
  assert.equal(identity.actor,'snakeqa');
  assert.match(identity.version,/^17[0-9]{4}$/);
  if(role){
   assert.ok(['snake_runtime','snake_recovery_runtime','snake_recovery_stranger'].includes(role));
   await client.query('SET ROLE '+role);
   assert.equal(await scalar(client,'SELECT current_user'),role);
   assert.equal(await scalar(client,'SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname=current_user'),false);
  }
  return client;
 };
 const apply=async client=>{
  for(const name of [...schemaFiles,...recoveryFiles])
   await client.query(await readFile(new URL(name,import.meta.url),'utf8'));
 };
 const owner=await connect();
 await owner.query('CREATE ROLE snake_runtime '+roleOptions);
 await owner.query('CREATE ROLE snake_recovery_runtime '+roleOptions);
 await owner.query('CREATE ROLE snake_recovery_owner '+roleOptions);
 await owner.query('CREATE ROLE snake_recovery_stranger '+roleOptions);
 await apply(owner);
 return {owner,connect,apply};
}

function batch(account,generation){
 return generateRecoveryCodes().map(code=>Buffer.from(recoveryCodeDigest(account,generation,code),'hex'));
}
const wallet=client=>scalar(client,'SELECT balance FROM snake_lab.players WHERE id=$1',[syntheticAccount]);
const issueSnapshot=(client,incarnation,session)=>client.query(
 'SELECT * FROM snake_lab.recovery_issue_snapshot_v1($1,$2)',[incarnation,session]
);
const redeemSnapshot=(client,incarnation)=>client.query(
 'SELECT * FROM snake_lab.recovery_redeem_snapshot_v1($1,$2)',[incarnation,username]
);
const issue=(client,incarnation,session,snapshot,digests)=>scalar(client,
 'SELECT snake_lab.recovery_issue_v1($1,$2,$3,$4,$5,$6,$7,$8,$9)',
 [incarnation,syntheticAccount,session,snapshot.auth_epoch,snapshot.generation,snapshot.salt,snapshot.verifier,snapshot.password_kdf,digests]
);
const ready=(client,incarnation,generation,digest)=>scalar(client,
 'SELECT snake_lab.recovery_code_ready_v1($1,$2,$3,$4)',[incarnation,syntheticAccount,generation,digest]
);
const consume=(client,incarnation,snapshot,digest,credential)=>scalar(client,
 'SELECT snake_lab.recovery_consume_v1($1,$2,$3,$4,$5,$6,$7,$8,$9)',
 [incarnation,syntheticAccount,username,snapshot.auth_epoch,snapshot.generation,digest,credential.salt,credential.verifier,credential.kdf]
);
const profile=async client=>(await client.query(
 'SELECT salt,verifier,password_kdf,auth_epoch FROM snake_lab.account_profile WHERE id=$1',[syntheticAccount]
)).rows[0];
const codeRows=async client=>(await client.query(
 'SELECT generation,digest,used_at FROM snake_lab.account_recovery_codes_v1 WHERE account_id=$1 ORDER BY digest',[syntheticAccount]
)).rows;
const sessionCount=client=>scalar(client,'SELECT count(*)::int FROM snake_lab.login_session WHERE account_id=$1',[syntheticAccount]);
const insertSession=(client,digest,expiry)=>client.query('INSERT INTO snake_lab.login_session(digest,account_id,expires_at) VALUES($1,$2,$3)',
 [digest,syntheticAccount,expiry]);
const seed=async(client,record)=>{
 await client.query('INSERT INTO snake_lab.players(id,balance) VALUES($1,100)',[syntheticAccount]);
 await client.query('INSERT INTO snake_lab.account_profile(id,name,name_key,salt,verifier,password_kdf,auth_epoch,created_at) VALUES($1,$2,$2,$3,$4,$5,$6,0)',
  [syntheticAccount,username,record.salt,record.verifier,record.password_kdf,record.auth_epoch]);
};
async function assertBlocked(inspector,clients){
 let observed=0;
 for(let i=0;i<80;i++){
  observed=await scalar(inspector,"SELECT count(*)::int FROM pg_stat_activity WHERE pid=ANY($1::int[]) AND wait_event_type='Lock'",
   [clients.map(c=>c.processID)]);
  if(observed===clients.length)return;
  await delay(20);
 }
 assert.equal(observed,clients.length,'both independent wire sessions must actually contend');
}

test('disposable PostgreSQL roles, recovery gates, contention, rollback and old logical snapshot caveat',{
 skip:!enabled?'explicit local fixture opt-in required':false,timeout:28000
},async t=>{
 const db=await newLoopbackLab(t);
 const {owner}=db;
 const old=newCredential();
 const firstDigest=randomHex(32),secondDigest=randomHex(32);
 const expires=Date.now()+60_000;
 const generationOne=batch(syntheticAccount,1);
 const inc=randomUUID(),externalReplacementInc=randomUUID();
 const snapshot={salt:old.salt,verifier:old.verifier,password_kdf:old.kdf,auth_epoch:'0',generation:'0'};
 await seed(owner,snapshot);
 await insertSession(owner,firstDigest,expires);await insertSession(owner,secondDigest,expires);
 const roleA=await db.connect('postgres','snake_recovery_runtime'),roleB=await db.connect('postgres','snake_recovery_runtime');
 const general=await db.connect('postgres','snake_runtime'),stranger=await db.connect('postgres','snake_recovery_stranger');
 for(const role of [general,stranger]){
  await assert.rejects(issueSnapshot(role,inc,firstDigest),{code:'42501'});
  await assert.rejects(role.query('SELECT * FROM snake_lab.account_recovery_codes_v1'),{code:'42501'});
 }
 await assert.rejects(roleA.query('SELECT verifier FROM snake_lab.account_profile'),{code:'42501'});
 await assert.rejects(roleA.query("UPDATE snake_lab.account_recovery_control_v1 SET enabled=true"),{code:'42501'});
 await assert.rejects(roleA.query('SELECT snake_lab._recovery_allowed_v1($1)',[inc]),{code:'42501'});
 await assert.rejects(roleA.query('DELETE FROM snake_lab.login_session'),{code:'42501'});
 assert.deepEqual((await owner.query('SELECT incarnation,enabled FROM snake_lab.account_recovery_control_v1')).rows,[{incarnation:null,enabled:false}]);
 assert.equal((await issueSnapshot(roleA,inc,firstDigest)).rowCount,0);
 assert.equal((await redeemSnapshot(roleA,inc)).rowCount,0);
 assert.equal(await issue(roleA,inc,firstDigest,snapshot,generationOne),null);
 assert.equal(await consume(roleA,inc,{auth_epoch:'0',generation:'1'},generationOne[0],newCredential()),false);
 assert.deepEqual(await codeRows(owner),[]);

 // Explicit synthetic owner operation, isolated to this generated cluster.
 await owner.query('UPDATE snake_lab.account_recovery_control_v1 SET enabled=true,incarnation=$1',[inc]);
 assert.equal(await issue(roleA,externalReplacementInc,firstDigest,snapshot,generationOne),null);
 const [fresh]=(await issueSnapshot(roleA,inc,firstDigest)).rows;
 assert.deepEqual(fresh,{id:String(syntheticAccount),...snapshot});
 assert.equal(await issue(roleA,inc,firstDigest,fresh,[...generationOne.slice(0,9),generationOne[0]]),null);
 assert.equal(await issue(roleA,inc,firstDigest,fresh,generationOne),'1');
 const issued=await codeRows(owner);
 assert.equal(issued.length,10);
 assert.ok(issued.every(row=>row.generation==='1'&&row.digest.length===32&&row.used_at===null));
 assert.equal(await issue(roleB,inc,firstDigest,fresh,batch(syntheticAccount,1)),null,'stale generation cannot replace the batch');

 // Force rollback when a whole new batch is already inserted but before the
 // function can return: old generation and all ten existing digests survive.
 await owner.query("CREATE FUNCTION snake_lab._fixture_batch_rollback() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture_batch_rollback' USING ERRCODE='23514'; END $$; CREATE TRIGGER fixture_batch_rollback AFTER INSERT ON snake_lab.account_recovery_codes_v1 FOR EACH STATEMENT EXECUTE FUNCTION snake_lab._fixture_batch_rollback()");
 const [beforeReplacement]=(await issueSnapshot(roleA,inc,firstDigest)).rows;
 await assert.rejects(issue(roleA,inc,firstDigest,beforeReplacement,batch(syntheticAccount,2)),{code:'23514'});
 assert.deepEqual(await codeRows(owner),issued);
 assert.deepEqual((await issueSnapshot(roleA,inc,firstDigest)).rows,[beforeReplacement]);
 await owner.query('DROP TRIGGER fixture_batch_rollback ON snake_lab.account_recovery_codes_v1');

 // Preserve selected synthetic state BEFORE a consume in a separate database
 // with its own tables. This is intentionally not a live/physical restore.
 await owner.query('CREATE DATABASE '+copyName);
 const oldOwner=await db.connect(copyName);await db.apply(oldOwner);
 await seed(oldOwner,await profile(owner));
 await insertSession(oldOwner,firstDigest,expires);await insertSession(oldOwner,secondDigest,expires);
 await oldOwner.query('UPDATE snake_lab.account_recovery_control_v1 SET enabled=true,incarnation=$1',[inc]);
 await oldOwner.query('INSERT INTO snake_lab.account_recovery_v1(account_id,generation) VALUES($1,1)',[syntheticAccount]);
 for(const row of issued)await oldOwner.query(
  'INSERT INTO snake_lab.account_recovery_codes_v1(account_id,generation,digest,used_at) VALUES($1,$2,$3,$4)',
  [syntheticAccount,row.generation,row.digest,row.used_at]
 );
 const staleReader=await db.connect(copyName,'snake_recovery_runtime');

 const [oldAttempt]=(await redeemSnapshot(roleA,inc)).rows;
 assert.equal(await ready(roleA,inc,1,generationOne[0]),true);
 const alternatives=[newCredential(),newCredential()];
 const blocker=await db.connect();
 await blocker.query('BEGIN');
 const attempt=[];
 try{
  await blocker.query('SELECT id FROM snake_lab.account_profile WHERE id=$1 FOR UPDATE',[syntheticAccount]);
  for(const [i,role] of [roleA,roleB].entries()){
   const pending=consume(role,inc,oldAttempt,generationOne[0],alternatives[i]);
   void pending.catch(()=>{});attempt.push(pending);
  }
  await assertBlocked(owner,[roleA,roleB]);
 }finally{await blocker.query('ROLLBACK');}
 const verdicts=await Promise.all(attempt);
 assert.deepEqual([...verdicts].sort(),[false,true]);
 const winner=alternatives[verdicts.indexOf(true)],after=await profile(owner);
 assert.deepEqual(after,{salt:winner.salt,verifier:winner.verifier,password_kdf:winner.kdf,auth_epoch:'1'});
 assert.equal(await wallet(owner),100);assert.equal(await sessionCount(owner),0);
 assert.equal((await codeRows(owner)).filter(row=>row.used_at!==null).length,1);
 assert.equal(await ready(roleA,inc,1,generationOne[0]),false);
 // A different unused code with the old verified credential epoch must not
 // burn; a fresh snapshot can still see that alternate code.
 assert.equal(await consume(roleA,inc,oldAttempt,generationOne[1],newCredential()),false);
 assert.equal(await ready(roleA,inc,1,generationOne[1]),true);

 // Failure during session revocation is after both code claim and credential
 // update. Transaction rollback retains the new independent login and code.
 const afterSession=randomHex(32);await insertSession(owner,afterSession,expires);
 await owner.query("CREATE FUNCTION snake_lab._fixture_consume_rollback() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture_consume_rollback' USING ERRCODE='23514'; END $$; CREATE TRIGGER fixture_consume_rollback BEFORE DELETE ON snake_lab.login_session FOR EACH ROW EXECUTE FUNCTION snake_lab._fixture_consume_rollback()");
 const [afterAttempt]=(await redeemSnapshot(roleB,inc)).rows;
 await assert.rejects(consume(roleB,inc,afterAttempt,generationOne[1],newCredential()),{code:'23514'});
 assert.deepEqual(await profile(owner),after);assert.equal(await sessionCount(owner),1);
 assert.equal(await ready(roleB,inc,1,generationOne[1]),true);
 assert.equal((await codeRows(owner)).filter(row=>row.used_at!==null).length,1);

 // Within a stale copy the old epoch and digest genuinely look valid. An
 // independent replacement incarnation refuses it. This exposes, rather
 // than claims to implement, full auth quarantine after a real restore.
 assert.equal((await profile(oldOwner)).auth_epoch,'0');
 assert.equal(await sessionCount(oldOwner),2);
 assert.equal(await ready(staleReader,inc,1,generationOne[0]),true);
 assert.equal(await ready(staleReader,externalReplacementInc,1,generationOne[0]),false);
 assert.equal((await issueSnapshot(staleReader,externalReplacementInc,firstDigest)).rowCount,0);
 assert.equal((await redeemSnapshot(staleReader,externalReplacementInc)).rowCount,0);
 assert.equal(await consume(staleReader,externalReplacementInc,oldAttempt,generationOne[0],newCredential()),false);
 assert.equal(await wallet(oldOwner),100);
});

test('dormant JS repository over actual PostgreSQL 17 results, atomic rollback, receipt loss and owner fence',{
 skip:!enabled?'explicit local fixture opt-in required':false,timeout:28000
},async t=>{
 const db=await newLoopbackLab(t);
 const {owner}=db;
 const a=await db.connect('postgres','snake_recovery_runtime');
 const b=await db.connect('postgres','snake_recovery_runtime');
 const general=await db.connect('postgres','snake_runtime');
 const stranger=await db.connect('postgres','snake_recovery_stranger');
 const inc=randomUUID(),replacementInc=randomUUID();
 const repository=(client,ownerIncarnation,execute=(sql,binds)=>client.query(sql,binds))=>
  makePostgresRecoveryRepository({ownerIncarnation,execute});
 const unavailable={name:'Error',message:'recovery_repository_unavailable'};
 const kdfOldPassword='test fixture existing password only';
 const kdfNewPassword='test fixture new password only';
 const kdfReplacementPassword='test fixture next password only';
 const old=await makePasswordRecord(kdfOldPassword);
 const newRecord=await makePasswordRecord(kdfNewPassword);
 const replacementRecord=await makePasswordRecord(kdfReplacementPassword);
 const firstDigest=randomHex(32), secondDigest=randomHex(32), otherDigest=randomHex(32);
 const expires=Date.now()+60_000, otherId=syntheticAccount+1;
 await seed(owner,{...old,auth_epoch:'0'});
 await insertSession(owner,firstDigest,expires);
 await insertSession(owner,secondDigest,expires);
 await owner.query('INSERT INTO snake_lab.players(id,balance) VALUES($1,230)',[otherId]);
 await owner.query('INSERT INTO snake_lab.account_profile(id,name,name_key,salt,verifier,password_kdf,auth_epoch,created_at) VALUES($1,$2,$2,$3,$4,$5,0,0)',
  [otherId,'recovery_fixture_other',old.salt,old.verifier,old.password_kdf]);
 await owner.query('INSERT INTO snake_lab.login_session(digest,account_id,expires_at) VALUES($1,$2,$3)',[otherDigest,otherId,expires]);
 const otherState=async()=>(await owner.query(
  'SELECT a.*,p.balance,s.expires_at FROM snake_lab.account_profile a JOIN snake_lab.players p ON p.id=a.id JOIN snake_lab.login_session s ON s.account_id=a.id WHERE a.id=$1 AND s.digest=$2',
  [otherId,otherDigest]
 )).rows;
 const originalOther=await otherState();
 assert.equal(originalOther.length,1);

 let proveResultLost=false,lostConsumes=0;
 const repoA=repository(a,inc,async(sql,binds)=>{
  const reply=await a.query(sql,binds);
  if(proveResultLost&&sql.includes('snake_lab.recovery_consume_v1(')){
   proveResultLost=false;
   assert.deepEqual(reply.rows,[{changed:true}]);
   lostConsumes++;
   // Synthetic loss after node-pg resolved the real autocommit. This is
   // neither a real TCP fault nor a command retry in the production client.
   throw Error('fixture_suppressed_committed_receipt');
  }
  return reply;
 });
 let rollbackFault=null;
 const repoB=repository(b,inc,async(sql,binds)=>{
  try{return await b.query(sql,binds);}
  catch(error){
   if(sql.includes('snake_lab.recovery_consume_v1('))rollbackFault={code:error.code,message:error.message};
   throw error;
  }
 });
 const repoNew=repository(b,replacementInc);
 const service=makeRecoveryService(repoA,{tryAcquire:()=>()=>{}});
 for(const client of [general,stranger])
  await assert.rejects(repository(client,inc).readIssueSnapshot(firstDigest),unavailable);
 assert.equal(await repoA.readIssueSnapshot(firstDigest),null);
 assert.equal(await repoB.readRedeemSnapshot(username,'0'.repeat(32)),null);
 assert.deepEqual(await codeRows(owner),[]);

 // The gate is explicitly enabled only in the disposable synthetic lab.
 await owner.query('UPDATE snake_lab.account_recovery_control_v1 SET enabled=true,incarnation=$1',[inc]);
 assert.equal(await repoNew.readIssueSnapshot(firstDigest),null);
 const shape=await repoA.readIssueSnapshot(firstDigest);
 assert.deepEqual(shape,{id:syntheticAccount,...old,auth_epoch:0,generation:0});
 assert.ok(Object.isFrozen(shape));
 const issueResult=await service.issue({sessionDigest:firstDigest,currentPassword:kdfOldPassword});
 assert.equal(issueResult.status,'issued');
 assert.equal(issueResult.generation,1);
 assert.equal(issueResult.codes.length,10);
 const issued=await codeRows(owner);
 assert.ok(issued.every(r=>r.generation==='1'&&Buffer.isBuffer(r.digest)&&r.digest.length===32&&r.used_at===null));
 assert.deepEqual(issued.map(r=>r.digest.toString('hex')).sort(),
  issueResult.codes.map(code=>recoveryCodeDigest(syntheticAccount,1,code)).sort());
 assert.equal(await repoB.readRedeemSnapshot('missing_fixture_user',issueResult.codes[0]),null);
 assert.equal(await repoB.readRedeemSnapshot(username,recoveryCodeDigest(syntheticAccount,1,issueResult.codes[0])),null);

 const [firstCode,secondCode]=issueResult.codes;
 const first=(await repoB.readRedeemSnapshot(username.toUpperCase(),firstCode));
 assert.deepEqual(first,{id:syntheticAccount,name_key:username,generation:1,auth_epoch:0});
 assert.ok(Object.isFrozen(first));
 const initialProfile=await profile(owner);
 await owner.query("CREATE FUNCTION snake_lab._fixture_repository_consume_rollback_v1() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture_repository_consume_rollback' USING ERRCODE='23514'; END $$; CREATE TRIGGER fixture_repository_consume_rollback BEFORE DELETE ON snake_lab.login_session FOR EACH ROW EXECUTE FUNCTION snake_lab._fixture_repository_consume_rollback_v1()");
 try{
  await assert.rejects(repoB.consumeFromSnapshot({snapshot:first,code:firstCode,credential:newRecord}),unavailable);
  assert.deepEqual(rollbackFault,{code:'23514',message:'fixture_repository_consume_rollback'});
  assert.deepEqual(await profile(owner),initialProfile);
  assert.deepEqual(await codeRows(owner),issued);
  assert.equal(await sessionCount(owner),2);
  assert.ok(await repoB.readRedeemSnapshot(username,firstCode));
 }finally{
  await owner.query('DROP TRIGGER fixture_repository_consume_rollback ON snake_lab.login_session');
 }
 assert.equal(await repoB.consumeFromSnapshot({snapshot:first,code:firstCode,credential:newRecord}),false,
  'a failed attempt cannot reuse the same bound snapshot; deliberately obtain a fresh read');

 const fresh=await repoA.readRedeemSnapshot(username,firstCode);
 proveResultLost=true;
 await assert.rejects(repoA.consumeFromSnapshot({snapshot:fresh,code:firstCode,credential:newRecord}),unavailable);
 assert.equal(lostConsumes,1);
 assert.equal(await repoA.consumeFromSnapshot({snapshot:fresh,code:firstCode,credential:newRecord}),false);
 assert.equal(lostConsumes,1);
 assert.equal(await repoB.readRedeemSnapshot(username,firstCode),null,'a fresh request also sees the committed single use');
 assert.equal(await repoB.readIssueSnapshot(firstDigest),null);
 assert.equal(await repoB.readIssueSnapshot(secondDigest),null);
 let reset=await profile(owner);
 assert.deepEqual(reset,{...newRecord,auth_epoch:'1'});
 assert.equal(await verifyPasswordRecord(kdfOldPassword,reset),false);
 assert.equal(await verifyPasswordRecord(kdfNewPassword,reset),true);
 assert.equal(await sessionCount(owner),0);
 assert.equal((await codeRows(owner)).filter(r=>r.used_at!==null).length,1);
 assert.equal(await wallet(owner),100);
 assert.deepEqual(await otherState(),originalOther);

 const postResetSession=randomHex(32);
 await insertSession(owner,postResetSession,expires);
 const priorOwnerIssue=await repoB.readIssueSnapshot(postResetSession);
 const priorOwnerConsume=await repoA.readRedeemSnapshot(username,secondCode);
 assert.equal(priorOwnerIssue.auth_epoch,1);
 assert.equal(priorOwnerConsume.auth_epoch,1);
 await owner.query('UPDATE snake_lab.account_recovery_control_v1 SET enabled=true,incarnation=$1',[replacementInc]);
 assert.equal(await repoA.readIssueSnapshot(postResetSession),null);
 assert.equal(await repoA.readRedeemSnapshot(username,secondCode),null);
 assert.equal(await repoA.consumeFromSnapshot({snapshot:priorOwnerConsume,code:secondCode,credential:replacementRecord}),false);
 assert.equal(await repoB.issueFromVerifiedSnapshot({snapshot:priorOwnerIssue,sessionDigest:postResetSession,
  digests:batch(syntheticAccount,2).map(d=>d.toString('hex'))}),null);
 assert.equal(await sessionCount(owner),1);
 assert.equal((await codeRows(owner)).filter(r=>r.used_at!==null).length,1);
 assert.equal((await repoNew.readIssueSnapshot(postResetSession)).generation,1);
 const current=await repoNew.readRedeemSnapshot(username,secondCode);
 assert.equal(await repoNew.consumeFromSnapshot({snapshot:current,code:secondCode,credential:replacementRecord}),true);
 reset=await profile(owner);
 assert.deepEqual(reset,{...replacementRecord,auth_epoch:'2'});
 assert.equal(await sessionCount(owner),0);
 assert.equal((await codeRows(owner)).filter(r=>r.used_at!==null).length,2);
 assert.equal(await wallet(owner),100);
 assert.deepEqual(await otherState(),originalOther);
});
