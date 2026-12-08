import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {execFile,spawn} from 'node:child_process';
import {once} from 'node:events';
import {constants} from 'node:fs';
import {access,mkdir,mkdtemp,readFile,readdir,realpath,rm,writeFile} from 'node:fs/promises';
import {createConnection,createServer} from 'node:net';
import {isAbsolute,join} from 'node:path';
import {performance} from 'node:perf_hooks';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {Client} from 'pg';
import {canonicalFinal,DAILY_REWARD_POLICY} from '../match-final.mjs';

const enabled=process.env.SNAKE_NATIVE_PITR_FIXTURE==='1';
const host='127.0.0.1',user='snakeqa',db='postgres';
const runFile=promisify(execFile),here=fileURLToPath(new URL('.',import.meta.url));
const scalar=async(c,sql,args=[])=>Object.values((await c.query(sql,args)).rows[0])[0];
const randomHex=n=>randomBytes(n).toString('hex');
const safeSqlPath=path=>/^\/tmp\/snake-qa21-pitr-[A-Za-z0-9]+\/[a-z_]+$/.test(path);

async function vacantPort(){
 const listener=createServer();
 listener.listen(0,host);await once(listener,'listening');
 const port=listener.address().port;
 await new Promise((ok,no)=>listener.close(e=>e?no(e):ok()));
 return port;
}

async function refused(port){
 await new Promise((resolve,reject)=>{
  const probe=createConnection({host,port});
  probe.setTimeout(750,()=>probe.destroy(new Error('refusal probe timed out')));
  probe.once('connect',()=>{probe.destroy();reject(Error('source port still accepts connections'));});
  probe.once('error',e=>e.code==='ECONNREFUSED'?resolve():reject(e));
 });
}

async function until(fn,label,ms=12000){
 const deadline=performance.now()+ms;
 do{
  if(await fn())return;
  await delay(50);
 }while(performance.now()<deadline);
 assert.fail(label);
}

const bool=(c,sql,args=[])=>scalar(c,sql,args);
const markerList=c=>scalar(c,"SELECT array_agg(label ORDER BY label) FROM pitr_probe.mark");
const receiptState=async c=>(await c.query(
 `SELECT match_id AS id, settled_at IS NOT NULL AS settled FROM snake_lab.match_receipts ORDER BY match_id`
)).rows;
const ledgerRows=async c=>(await c.query(
 `SELECT match_id AS id,player_id::int AS account,coins FROM snake_lab.match_ledger ORDER BY match_id`
)).rows;
const balance=c=>scalar(c,'SELECT balance FROM snake_lab.players WHERE id=7');

test('disposable PostgreSQL WAL replays to a named point and requeues one durable payout exactly once',
 {skip:enabled?false:'set SNAKE_NATIVE_PITR_FIXTURE=1 for disposable local native PITR',timeout:145000},async t=>{
  assert.equal(process.platform,'linux','fixture is Linux-only');
  assert.equal(typeof process.getuid,'function');
  assert.notEqual(process.getuid(),0,'use an unprivileged user; fixture never provisions system accounts');

  const clientBin=process.env.SNAKE_PG_BIN_DIR;
  assert.ok(clientBin&&isAbsolute(clientBin),'SNAKE_PG_BIN_DIR must name the absolute PostgreSQL 17 tools directory');
  const nativeBin=join(here,'node_modules','@embedded-postgres','linux-'+process.arch,'native','bin');
  const password=randomHex(24);
  // Pass only our generated credential. In particular PGSERVICE/PGOPTIONS
  // or user-local PG configuration cannot silently redirect these tools.
  const env={PATH:'/usr/bin:/bin',LC_ALL:'C',LANG:'C',PGPASSWORD:password,PGSERVICEFILE:'/dev/null'};
  const tool=async(bin,args,timeout=30000)=>{
   try{return await runFile(bin,args,{env,timeout,maxBuffer:1024*1024});}
   catch(e){throw Error(`fixture tool failed: ${bin.split('/').at(-1)} (${String(e.code??e.signal??'unknown')})`);}
  };
  const names={
   initdb:join(nativeBin,'initdb'),
   postgres:join(nativeBin,'postgres'),
   pg_basebackup:join(clientBin,'pg_basebackup'),
   pg_verifybackup:join(clientBin,'pg_verifybackup')
  };
  for(const [name,path] of Object.entries(names)){
   await access(path,constants.X_OK);
   const v=(await tool(path,['--version'])).stdout.trim();
   assert.match(v,/PostgreSQL\)?\s+17(?:[.\s]|$)/,name+' must be PostgreSQL 17');
  }

  const root=await mkdtemp('/tmp/snake-qa21-pitr-');
  const sourceData=join(root,'source'),restoreData=join(root,'restored'),archive=join(root,'archive');
  for(const dir of [sourceData,restoreData,archive])assert.ok(safeSqlPath(dir));
  const owned=[];
  t.after(async()=>{
   // A cleanup error prevents rm: never delete underneath a live process.
   for(const entry of owned.reverse())await entry.stop();
   await rm(root,{recursive:true,force:true});
  });
  await mkdir(archive,{mode:0o700});
  const passwordFile=join(root,'initpw');
  await writeFile(passwordFile,password+'\n',{mode:0o600,flag:'wx'});
  try{
   await tool(names.initdb,[
    '--pgdata='+sourceData,'--username='+user,'--pwfile='+passwordFile,
    '--auth=scram-sha-256','--encoding=UTF8','--locale=C'
   ]);
  }finally{await rm(passwordFile,{force:true});}

  async function launch(data,port,params){
   const flags=[
    '-D',data,'-p',String(port),'-c','listen_addresses='+host,'-c','unix_socket_directories=',
    '-c','fsync=on','-c','synchronous_commit=on','-c','full_page_writes=on', ...params.flatMap(p=>['-c',p])
   ];
   const child=spawn(names.postgres,flags,{env,stdio:['ignore','ignore','pipe']});
   const ended=new Promise(resolve=>{
    child.once('error',e=>resolve({error:e.code}));
    child.once('close',(code,signal)=>resolve({code,signal}));
   });
   const clients=[];
   let logs='',stopping;
   child.stderr.on('data',d=>{logs=(logs+d.toString()).slice(-40000);});
   owned.push({stop});
   async function connect(){
    const c=new Client({host,port,user,password,database:db,ssl:false,options:'',
     connectionTimeoutMillis:1000,query_timeout:6000,statement_timeout:5000,application_name:'snake_pitr_fixture'});
    c.on('error',()=>{});
    clients.push(c);await c.connect();
    const ident=(await c.query(`SELECT host(inet_server_addr()) AS host,inet_server_port() AS port,
      current_database() AS database,current_user AS actor,current_setting('data_directory') AS data,
      current_setting('server_version_num') AS version,current_setting('unix_socket_directories') AS sockets,
      current_setting('fsync') AS fsync,current_setting('synchronous_commit') AS sync,
      current_setting('full_page_writes') AS pages`)).rows[0];
    assert.deepEqual([ident.host,ident.port,ident.database,ident.actor,ident.sockets,ident.fsync,ident.sync,ident.pages],
      [host,port,db,user,'','on','on','on']);
    assert.match(ident.version,/^17[0-9]{4}$/);
    assert.equal(await realpath(ident.data),await realpath(data));
    return c;
   }
   function stop(){
    return stopping??=(async()=>{
     await Promise.race([Promise.allSettled(clients.map(c=>c.end())),delay(2500)]);
     if(child.exitCode===null&&child.signalCode===null)child.kill('SIGINT');
     let shutdown;
     const done=new AbortController();
     try{shutdown=await Promise.race([ended,delay(8000,null,{signal:done.signal})]);}
     finally{done.abort();}
     if(shutdown===null){
      child.kill('SIGKILL');
      const killed=new AbortController();
      try{await Promise.race([ended,delay(2000,null,{signal:killed.signal})]);}
      finally{killed.abort();}
      assert.fail('native cluster exceeded cleanup deadline; disposable PGDATA retained');
     }
     assert.deepEqual(shutdown,{code:0,signal:null},'native cluster shutdown was not clean; disposable PGDATA retained');
    })();
   }
   // Source must accept ordinary connections; restored node deliberately
   // disables hot standby so the same event occurs only after promotion.
   await until(async()=>{
    if(child.exitCode!==null||child.signalCode!==null)
     assert.fail('native PostgreSQL exited before accepting fixture connections: '+logs.slice(-1400));
    return logs.includes('database system is ready to accept connections');
   },'native PostgreSQL readiness or target promotion timed out',20000);
   return {connect,stop,logs:()=>logs};
  }

  const sourcePort=await vacantPort();
  const source=await launch(sourceData,sourcePort,[
   'archive_mode=on','archive_timeout=0','wal_level=replica','max_wal_senders=3','hot_standby=off',
   `archive_command=cp "%p" "${archive}/.%f.tmp" && mv -f "${archive}/.%f.tmp" "${archive}/%f"`
  ]);
  const owner=await source.connect();
  assert.equal(await scalar(owner,'SHOW archive_mode'),'on');
  assert.equal(await bool(owner,'SELECT pg_is_in_recovery()'),false);
  for(const role of ['snake_runtime','snake_pitr_stranger'])
   await owner.query('CREATE ROLE '+role+' NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS');
  for(const file of ['schema.sql','account-schema.sql','runtime-grants.sql','password-kdf-v1.sql','session-epoch-v1.sql','lifecycle-v1.sql'])
   await owner.query(await readFile(new URL(file,import.meta.url),'utf8'));
  await owner.query(`CREATE SCHEMA pitr_probe;
   CREATE TABLE pitr_probe.mark(label text PRIMARY KEY);
   INSERT INTO pitr_probe.mark VALUES('base');`);

  const sourceArgs=['--host='+host,'--port='+sourcePort,'--username='+user,'--no-password'];
  const backupStarted=performance.now();
  await tool(names.pg_basebackup,[...sourceArgs,'--pgdata='+restoreData,'--format=plain',
   '--wal-method=none','--checkpoint=fast'],40000);
  const baseBackupMs=performance.now()-backupStarted;
  assert.equal((await readdir(join(restoreData,'pg_wal'))).some(n=>/^[0-9A-F]{24}$/.test(n)),false);
  // This package may not provide pg_waldump next to pg_verifybackup: verify
  // the manifest/files here; actual restore below must separately read WAL.
  await tool(names.pg_verifybackup,['--no-parse-wal',restoreData]);
  assert.ok((await readdir(restoreData)).includes('backup_manifest'));

  const oldEpoch=randomUUID(),newEpoch=randomUUID(),oldSession=randomHex(32);
  const match={applied:'pitr-before-applied',pending:'pitr-before-pending',started:'pitr-before-started'};
  const seat='pitr-seat-007';
  const start=(id,epoch,round)=>JSON.stringify({matchId:id,owner:epoch,policy:DAILY_REWARD_POLICY,
   arena:'ice',room:'PYTR23',rulesVersion:'fixture-v1',round,seed:7,roster:[{seat,account:7}]});
  const final=(id,finishedAt)=>canonicalFinal({matchId:id,arena:'ice',cause:'time',rewardPolicy:DAILY_REWARD_POLICY,finishedAt,
   ranking:[{id:seat,nick:'PITR fixture',rank:1,score:11}],awards:[{userId:7,coins:10,seat}]});
  await owner.query('INSERT INTO snake_lab.players(id,balance) VALUES(7,100)');
  await owner.query(`INSERT INTO snake_lab.account_profile(id,name,name_key,salt,verifier,created_at,equipped)
    VALUES(7,'PITR fixture','pitr-fixture',$1,$2,0,'mint')`,[randomHex(16),randomHex(64)]);
  await owner.query("INSERT INTO snake_lab.owned_cosmetic(account_id,item) VALUES(7,'mint')");
  await owner.query('INSERT INTO snake_lab.login_session(digest,account_id,expires_at) VALUES($1,7,$2)',
    [oldSession,Date.now()+3600000]);
  const runtime=await source.connect();await runtime.query('SET ROLE snake_runtime');
  assert.equal(await scalar(runtime,'SELECT snake_lab.claim_match_authority_v1($1)',[oldEpoch]),0);
  const fixedFinishedAt=Date.now();
  const appliedBody=final(match.applied,fixedFinishedAt),pendingBody=final(match.pending,fixedFinishedAt);
  for(const [i,id,body] of [[1,match.applied,appliedBody],[2,match.pending,pendingBody],[3,match.started,null]]){
   assert.equal(await bool(runtime,'SELECT snake_lab.begin_timed_match_v1($1,$2,$3)',[oldEpoch,id,start(id,oldEpoch,i)]),true);
   if(body)assert.equal(await bool(runtime,'SELECT snake_lab.finalize_timed_match_v1($1,$2,$3)',[oldEpoch,id,body]),true);
   if(i===1)assert.equal(await scalar(runtime,'SELECT snake_lab.settle_next()'),id);
  }
  assert.equal(await balance(owner),110);
  assert.deepEqual(await receiptState(owner),[{id:match.applied,settled:true},{id:match.pending,settled:false}]);

  await owner.query("INSERT INTO pitr_probe.mark VALUES('before_target')");
  const point='snake_qa21_'+randomHex(6);
  const targetTime=Date.now(),targetLsn=await scalar(owner,'SELECT pg_create_restore_point($1)::text',[point]);
  assert.match(targetLsn,/^[0-9A-F]+\/[0-9A-F]+$/);
  // Prove these writes really committed on the source, then ensure their WAL
  // also exists in the same archive available to the recovery process.
  assert.equal(await scalar(runtime,'SELECT snake_lab.settle_next()'),match.pending);
  await owner.query(`BEGIN;
   INSERT INTO pitr_probe.mark VALUES('after_target');
   INSERT INTO snake_lab.owned_cosmetic(account_id,item) VALUES(7,'lagoon');
   UPDATE snake_lab.account_profile SET equipped='lagoon' WHERE id=7;
   DELETE FROM snake_lab.login_session WHERE account_id=7; COMMIT;`);
  const afterCommitTime=Date.now();
  assert.deepEqual(await markerList(owner),['after_target','base','before_target']);
  assert.equal(await balance(owner),120);
  assert.equal(await scalar(owner,"SELECT equipped FROM snake_lab.account_profile WHERE id=7"),'lagoon');
  const targetWal=await scalar(owner,'SELECT pg_walfile_name($1::pg_lsn)',[targetLsn]);
  const lastWal=await scalar(owner,'SELECT pg_walfile_name(pg_current_wal_insert_lsn())');
  const walSegments=[...new Set([targetWal,lastWal])];
  for(const segment of walSegments)assert.match(segment,/^[0-9A-F]{24}$/);
  await owner.query('SELECT pg_switch_wal()');
  await until(async()=>{
   const archivedFiles=await readdir(archive);
   return walSegments.every(segment=>archivedFiles.includes(segment));
  },'required completed WAL segments were not archived');
  await source.stop();
  await refused(sourcePort);

  await writeFile(join(restoreData,'recovery.signal'),'',{flag:'wx',mode:0o600});
  let restorePort=await vacantPort();
  while(restorePort===sourcePort)restorePort=await vacantPort();
  const recoveryStarted=performance.now();
  const restored=await launch(restoreData,restorePort,[
   'archive_mode=off','hot_standby=off','recovery_target_timeline=current',
   `restore_command=cp "${archive}/%f" "%p"`,
   'recovery_target_name='+point,'recovery_target_action=promote'
  ]);
  const restoredOwner=await restored.connect();
  const recoveryReadyMs=performance.now()-recoveryStarted;
  assert.equal(await bool(restoredOwner,'SELECT pg_is_in_recovery()'),false);
  assert.match(restored.logs(),new RegExp('recovery stopping at restore point "'+point+'"'));
  assert.ok(restored.logs().includes('restored log file'));
  assert.deepEqual(await markerList(restoredOwner),['base','before_target']);
  assert.equal(await balance(restoredOwner),110);
  assert.deepEqual(await receiptState(restoredOwner),[{id:match.applied,settled:true},{id:match.pending,settled:false}]);
  assert.equal(await scalar(restoredOwner,'SELECT payload FROM snake_lab.match_receipts WHERE match_id=$1',[match.applied]),appliedBody);
  assert.equal(await scalar(restoredOwner,'SELECT payload FROM snake_lab.match_receipts WHERE match_id=$1',[match.pending]),pendingBody);
  assert.deepEqual(await ledgerRows(restoredOwner),[{id:match.applied,account:7,coins:10}]);
  assert.equal(await scalar(restoredOwner,'SELECT equipped FROM snake_lab.account_profile WHERE id=7'),'mint');
  assert.deepEqual(await scalar(restoredOwner,'SELECT array_agg(item ORDER BY item) FROM snake_lab.owned_cosmetic WHERE account_id=7'),['mint']);

  // Test operator-controlled quarantine before serving requests: PITR itself
  // necessarily restores target-time credentials/session rows, not their later revocations.
  assert.equal(await scalar(restoredOwner,'SELECT count(*)::int FROM snake_lab.login_session WHERE digest=$1',[oldSession]),1);
  await restoredOwner.query(`BEGIN; DELETE FROM snake_lab.login_session;
     UPDATE snake_lab.account_profile SET auth_epoch=auth_epoch+1; COMMIT;`);
  assert.equal(await scalar(restoredOwner,'SELECT count(*)::int FROM snake_lab.login_session'),0);
  assert.equal(await scalar(restoredOwner,'SELECT auth_epoch::int FROM snake_lab.account_profile WHERE id=7'),1);

  const first=await restored.connect(),second=await restored.connect(),stranger=await restored.connect();
  await first.query('SET ROLE snake_runtime');await second.query('SET ROLE snake_runtime');
  await stranger.query('SET ROLE snake_pitr_stranger');
  assert.equal(await bool(first,"SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname=current_user"),false);
  await assert.rejects(first.query('SELECT * FROM snake_lab.simulation_authority_v1'),{code:'42501'});
  await assert.rejects(stranger.query('SELECT * FROM snake_lab.account_profile'),{code:'42501'});
  await assert.rejects(first.query('SELECT snake_lab.begin_timed_match_v1($1,$2,$3)',[oldEpoch,match.started,start(match.started,oldEpoch,3)]),/authority_lost/);
  assert.equal(await scalar(restoredOwner,'SELECT epoch::text FROM snake_lab.simulation_authority_v1'),oldEpoch);
  assert.equal(await scalar(first,'SELECT snake_lab.claim_match_authority_v1($1)',[newEpoch]),1);
  await assert.rejects(second.query('SELECT snake_lab.claim_match_authority_v1($1)',[randomUUID()]),/match_authority_in_use/);
  await assert.rejects(first.query('SELECT snake_lab.finalize_timed_match_v1($1,$2,$3)',[oldEpoch,match.applied,appliedBody]),/authority_lost/);
  await assert.rejects(first.query('SELECT snake_lab.record_match($1,$2)',[match.applied,appliedBody]),/durable_match_requires_authority/);
  const race=await Promise.all([scalar(first,'SELECT snake_lab.settle_next()'),scalar(second,'SELECT snake_lab.settle_next()')]);
  assert.deepEqual(race.filter(Boolean),[match.pending]);
  assert.equal(await scalar(first,'SELECT snake_lab.settle_next()'),null);
  assert.deepEqual(await ledgerRows(restoredOwner),[
   {id:match.applied,account:7,coins:10},{id:match.pending,account:7,coins:10}
  ]);
  assert.equal(await balance(restoredOwner),120);
  const history=(await first.query(`SELECT match_id AS id,coins FROM snake_lab.match_history WHERE player_id=7 ORDER BY match_id`)).rows;
  assert.deepEqual(history,[{id:match.applied,coins:10},{id:match.pending,coins:10}]);
  assert.deepEqual((await restoredOwner.query('SELECT state,abort_reason FROM snake_lab.match_lifecycle_v1 WHERE match_id=$1',[match.started])).rows,
    [{state:'aborted',abort_reason:'server_restart'}]);
  assert.equal(await scalar(restoredOwner,'SELECT epoch::text FROM snake_lab.simulation_authority_v1'),newEpoch);
  await restored.stop();
  await refused(restorePort);

  t.diagnostic(JSON.stringify({profile:'local-native-pitr-named-target',sourceAndRestoreStopped:true,
   backupManifestVerified:true,walParseByManifestTool:false,realServerReplayedArchive:true,
   archivedRequiredWalSegments:walSegments.length,targetReachedAndPromoted:true,baseBackupMs:Math.round(baseBackupMs),
   recoveryReadyMs:Math.round(recoveryReadyMs),targetToConfirmedPostTargetCommitMs:afterCommitTime-targetTime,
   cutoffVerified:true,preTargetAppliedPayoutNotRepeated:true,pendingPayoutSettledOnce:true,
   staleAuthorityFenced:true,restoredSessionQuarantinedManually:true,
   documentScope:'synthetic disposable fixture; not provider RPO/RTO or live deployment'}));
 });
