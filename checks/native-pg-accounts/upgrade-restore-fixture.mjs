import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
import {createInterface} from 'node:readline';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {chmod,copyFile,mkdtemp,open,readFile,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {basename,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {openOwnedPostgresStagingLab} from '../../staging/persistent-lab.mjs';
import {digest} from '../../staging/gate.mjs';
import {sealBackupArchive,openVerifiedBackupArchive} from './backup-archive.mjs';
import {assertHostedPostgresTarget} from '../../accounts/postgres-lab/hosted-target-preflight.mjs';
import {assertFailedStartupProcess} from '../../accounts/postgres-lab/startup-supervisor.fixture.mjs';

const required=process.argv.slice(2);
assert.equal(required.length,2);
const previous=resolve(required[0]),priorManifest=required[1];
const hash=x=>createHash('sha256').update(x).digest('hex');
assert.match(priorManifest,/^[a-f0-9]{64}$/);
const files=await readFile(join(previous,'CHECKSUMS.sha256'));
assert.equal(hash(files),priorManifest,'previous_manifest_changed');
const manifest=new Map(files.toString().trimEnd().split('\n').map(l=>[l.slice(66),l.slice(0,64)]));
for(const [file,sha] of manifest){
 assert.match(file,/^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._/-]+$/);
 assert.equal(hash(await readFile(join(previous,file))),sha,'previous_source_changed');
}
assert.ok(manifest.has('staging/persistent-lab.mjs')&&manifest.has('server.mjs'));
const {openOwnedPostgresStagingLab:oldServer}=await import(pathToFileURL(join(previous,'staging/persistent-lab.mjs')));
const {Client}=createRequire(new URL('../../accounts/postgres-lab/package.json',import.meta.url))('pg');
const {default:EmbeddedPostgres}=await import(new URL('../../accounts/postgres-lab/node_modules/embedded-postgres/dist/index.js',import.meta.url));
const binary=process.env.SNAKE_PG_BIN_DIR;
assert.ok(typeof binary==='string'&&binary.startsWith('/'));
for(const exe of ['pg_dump','pg_restore'])assert.match(execFileSync(join(binary,exe),['--version'],{encoding:'utf8'}),/PostgreSQL\) 17\./);
const hex=()=>randomBytes(24).toString('hex');
const reserve=async()=>{
 const s=createServer().listen(0,'127.0.0.1');await once(s,'listening');
 const port=s.address().port;await new Promise((ok,no)=>s.close(e=>e?no(e):ok()));return port;
};
const bench=await mkdtemp(join(tmpdir(),'snake-pg-browser-backup-'));
const all=[];
let app,db,restoredCluster,phase=0,lost=false,failureStage='setup';
const accessCode=hex();
const port=await reserve(),origin='https://127.0.0.1:'+port;
const key=join(bench,'tls.key'),cert=join(bench,'tls.pem');
execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1',
 '-subj','/CN=Disposable upgrade fixture','-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',cert],{stdio:'ignore',timeout:6000});
const tls={key:await readFile(key),cert:await readFile(cert)};
const schema=(file,old=false)=>readFile(old?join(previous,'accounts/postgres-lab',file):new URL('../../accounts/postgres-lab/'+file,import.meta.url),'utf8');

async function newCluster(){
 const root=await mkdtemp(join(tmpdir(),'snake-stage-pg-owned-'));
 const c={root,pgPort:await reserve(),database:'snake_lab_owned_'+randomBytes(6).toString('hex'),ownerPassword:hex(),runtime:hex(),running:false};
 all.push(c);
 c.engine=new EmbeddedPostgres({databaseDir:join(root,'db'),user:'snakeqa',password:c.ownerPassword,port:c.pgPort,
  persistent:true,authMethod:'scram-sha-256',initdbFlags:['--locale=C','--encoding=UTF8'],
  postgresFlags:['-c','listen_addresses=127.0.0.1','-c','unix_socket_directories=','-c','fsync=on','-c','synchronous_commit=on'],onLog:()=>{}});
 await c.engine.initialise();await startPg(c);
 await c.engine.createDatabase(c.database);
 return c;
}
async function startPg(c){await c.engine.start();c.running=true;}
async function stopPg(c){if(c.running){await c.engine.stop();c.running=false;}}
async function connect(c){
 const con=new Client({user:'snakeqa',host:'127.0.0.1',port:c.pgPort,database:c.database,password:c.ownerPassword,
  connectionTimeoutMillis:4000,statement_timeout:5000});
 await con.connect();return con;
}
const scalar=async(c,sql)=>Object.values((await c.query(sql)).rows[0])[0];
const role=c=>db.query("CREATE ROLE snake_runtime LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+c.runtime+"'");
async function serve(c,open){
 lost=false;
 app=await open({owned:{root:c.root,postmaster:c.engine.process,port:c.pgPort,database:c.database,password:c.runtime},
  codeHash:digest(accessCode),publicOrigin:origin,tls,roundOptions:{seconds:4.8,countdown:.36},onAuthorityLost(){lost=true;}});
 app.listen(port,'127.0.0.1');await once(app,'listening');
}
async function stopApp(){if(app){assert.equal(lost,false);await app.stop();app=null;}}
async function stopDb(){if(db){await db.end();db=null;}}
function pgTool(c,exe,args,inputFd='ignore'){
 return execFileSync(join(binary,exe),['--host=127.0.0.1','--port='+c.pgPort,'--username=snakeqa','--dbname='+c.database,'--no-password',...args],{
  env:{PATH:process.env.PATH,LD_LIBRARY_PATH:process.env.LD_LIBRARY_PATH??'',PGPASSWORD:c.ownerPassword},timeout:20000,stdio:[inputFd,'pipe','pipe']});
}
async function audit(){
 const profiles=(await db.query('SELECT p.balance,a.equipped FROM snake_lab.players p JOIN snake_lab.account_profile a ON a.id=p.id ORDER BY p.id')).rows;
 const counts=(await db.query(`SELECT
  (SELECT count(*)::int FROM snake_lab.owned_cosmetic) AS owned,
  (SELECT count(*)::int FROM snake_lab.match_ledger WHERE coins=10) AS ledger,
  (SELECT count(*)::int FROM snake_lab.match_history) AS history,
  (SELECT count(*)::int FROM snake_lab.match_receipts) AS receipts,
  (SELECT count(*)::int FROM snake_lab.match_receipts WHERE settled_at IS NULL) AS pending,
  (SELECT count(*)::int FROM snake_lab.match_outcome) AS outcomes`)).rows[0];
 const bodies=(await db.query('SELECT payload FROM snake_lab.match_receipts ORDER BY match_id')).rows.map(r=>hash(r.payload));
 return {profiles,...counts,bodies};
}
try{
 failureStage='original_process';
 const src=await newCluster();db=await connect(src);
 for(const file of ['schema.sql','account-schema.sql'])await db.query(await schema(file,true));
 await role(src);
 for(const file of ['runtime-grants.sql','lifecycle-v1.sql','password-kdf-v1.sql','session-epoch-v1.sql'])await db.query(await schema(file,true));
 await serve(src,oldServer);
 console.log(JSON.stringify({origin,accessCode}));
 let baseline;
 const input=createInterface({input:process.stdin,crlfDelay:Infinity});
 for await(const line of input){
  if(line==='upgrade'&&phase===0){
   failureStage='upgrade_check';
   baseline=await audit();
   assert.deepEqual(baseline.profiles,[{balance:50,equipped:'mint'},{balance:10,equipped:'sunset'}]);
   assert.deepEqual([baseline.owned,baseline.ledger,baseline.history,baseline.receipts,baseline.pending,baseline.outcomes],[2,2,2,1,0,2]);
   const prevPid=src.engine.process.pid;
   await stopApp();await stopDb();await stopPg(src);await startPg(src);
   assert.notEqual(src.engine.process.pid,prevPid);
   db=await connect(src);
   await db.query(await schema('account-economy-fence-v1.sql'));
   assert.deepEqual(await audit(),baseline);
   await serve(src,openOwnedPostgresStagingLab);
   phase=1;console.log(JSON.stringify({phase:'upgraded',restartedPostgres:true,unchangedBeforeTraffic:true,baseline}));
  }else if(line==='restore'&&phase===1){
   failureStage='backup_restore';
   assert.deepEqual(await audit(),baseline);
   await stopApp();
   const backup=join(bench,'roundtrip.backup'),started=performance.now();
   pgTool(src,'pg_dump',['--format=custom','--schema=snake_lab','--file='+backup]);
   const dumpMs=Math.round(performance.now()-started);
   await chmod(backup,0o600);
   const archive=await sealBackupArchive(bench,basename(backup));
   // Exercise the guard on a same-length copy of an actual pg_dump, not
   // just an invalid fixture header. Do not send the altered file to PG.
   const changed=join(bench,'changed.backup');
   await copyFile(backup,changed);await chmod(changed,0o600);
   const alter=await open(changed,'r+');
   try{
    const byte=Buffer.alloc(1);
    assert.equal((await alter.read(byte,0,1,archive.bytes-1)).bytesRead,1);
    byte[0]^=1;assert.equal((await alter.write(byte,0,1,archive.bytes-1)).bytesWritten,1);
   }finally{await alter.close();}
   await assert.rejects(async()=>{
    const opened=await openVerifiedBackupArchive(bench,basename(changed),archive);
    await opened.close();
   },/backup_archive_integrity_mismatch/);
   await rm(changed);
   await stopDb();await stopPg(src);
   const dest=restoredCluster=await newCluster();assert.notEqual(dest.root,src.root);assert.notEqual(dest.pgPort,src.pgPort);
   db=await connect(dest);await role(dest);
   const verified=await openVerifiedBackupArchive(bench,basename(backup),archive);
   const startedRestore=performance.now();
   try{
    // Pass the same checked descriptor as stdin. No reopening the path
    // after the check and no alternate target outside this fixture.
    pgTool(dest,'pg_restore',['--exit-on-error','--single-transaction'],verified.fd);
   }finally{await verified.close();}
   const restoreMs=Math.round(performance.now()-startedRestore);
   assert.deepEqual(await audit(),baseline);
   assert.equal(await scalar(db,"SELECT has_table_privilege('snake_runtime','snake_lab.account_economy_config_v1','SELECT')"),false);
   const copiedSessions=await scalar(db,'SELECT count(*)::int FROM snake_lab.login_session');
   assert.ok(copiedSessions>=2);
   await db.query('BEGIN; DELETE FROM snake_lab.login_session; UPDATE snake_lab.account_profile SET auth_epoch=auth_epoch+1; COMMIT;');
   assert.equal(await scalar(db,'SELECT count(*)::int FROM snake_lab.login_session'),0);
   // The synthetic restored target is not trusted simply because it connects.
   const runtime=new Client({host:'127.0.0.1',port:dest.pgPort,database:dest.database,
    user:'snake_runtime',password:dest.runtime,connectionTimeoutMillis:1500,statement_timeout:2000});
   await runtime.connect();
   try{
    const expected={database:dest.database,accountEconomyProfile:'demo-v1'};
    assert.deepEqual(await assertHostedPostgresTarget(runtime,expected),{storage:'postgres',accountEconomyProfile:'demo-v1'});
    await assert.rejects(assertHostedPostgresTarget(runtime,{...expected,database:'not_this_database'}),/postgres_target_identity_or_privileges/);
    await assert.rejects(assertHostedPostgresTarget(runtime,{...expected,accountEconomyProfile:'public-v1'}),/account_economy_profile_mismatch/);
    await assert.rejects(assertHostedPostgresTarget(db,expected),/postgres_target_identity_or_privileges/);
    await db.query('GRANT UPDATE (coins) ON snake_lab.match_ledger TO snake_runtime');
    try{
     await assert.rejects(assertHostedPostgresTarget(runtime,expected),/postgres_target_schema_or_grants/);
    }finally{
     await db.query('REVOKE UPDATE (coins) ON snake_lab.match_ledger FROM snake_runtime');
    }
    for(const grant of ['USAGE ON SEQUENCE snake_lab.account_ids',
     'EXECUTE ON FUNCTION snake_lab.begin_timed_match_v1(uuid,text,text)']){
     await db.query('REVOKE '+grant+' FROM snake_runtime');
     try{
      await assert.rejects(assertHostedPostgresTarget(runtime,expected),/postgres_target_schema_or_grants/);
     }finally{
      await db.query('GRANT '+grant+' TO snake_runtime');
     }
    }
    assert.deepEqual(await assertHostedPostgresTarget(runtime,expected),{storage:'postgres',accountEconomyProfile:'demo-v1'});
    assert.deepEqual(await audit(),baseline);
   }finally{await runtime.end();}
   await serve(dest,openOwnedPostgresStagingLab);
   phase=2;console.log(JSON.stringify({phase:'restored',targetPreflightDeniedWrongIdentityProfileAndGrants:true,dumpMs,restoreMs,archive,sameLengthCorruptionBlockedBeforeRestore:true,restoreUsedVerifiedDescriptor:true,distinctCluster:true,copiedSessionsRevoked:copiedSessions,baseline}));
  }else if(line==='handoff'&&phase===2){
   failureStage='single_owner_handoff';
   const epoch=()=>scalar(db,'SELECT epoch FROM snake_lab.simulation_authority_v1');
   const originalEpoch=await epoch();
   assert.ok(originalEpoch);
   assert.deepEqual(await app.beginDrain({timeoutMs:4000}),
    {status:'drained',active:0,preparing:0,settling:0,unconfirmedStarts:0});
   // A drained but still healthy owner has not surrendered its lock.
   const rejected=await assertFailedStartupProcess({
    host:'127.0.0.1',port:restoredCluster.pgPort,user:'snake_runtime',
    password:restoredCluster.runtime,database:restoredCluster.database,
    max:4,statement_timeout:2000,connectionTimeoutMillis:1500
   },{authorityStartupTimeoutMs:2000,readinessMs:5000,disposalGraceMs:1000});
   assert.deepEqual([rejected.error,rejected.opened,rejected.forced,rejected.code],
    ['match_authority_in_use',false,false,2]);
   assert.equal(await epoch(),originalEpoch);
   assert.deepEqual(await audit(),baseline);
   await stopApp();
   // This creates a fresh game and pool against the same, still running DB.
   await serve(restoredCluster,openOwnedPostgresStagingLab);
   assert.notEqual(await epoch(),originalEpoch);
   assert.deepEqual(await audit(),baseline);
   phase=3;console.log(JSON.stringify({phase:'handed_off',secondProcessReadyBeforeStop:false,
    oldAuthorityUnchangedUntilStop:true,newAuthorityAfterStop:true,receiptAndWalletsUnchanged:true}));
  }else if(line==='done'&&phase===3){
   failureStage='final_replay_check';
   assert.deepEqual(await audit(),baseline);
   console.log(JSON.stringify({phase:'finished',unchangedAfterTraffic:true,postgres:await scalar(db,'SHOW server_version')}));
   phase=4;input.close();process.stdin.pause();break;
  }else throw Error('unexpected_fixture_phase');
 }
 assert.equal(phase,4);
}catch(e){console.error(JSON.stringify({stage:failureStage,code:e.code??e.name,issue:e.message?.slice(0,100)}));process.exitCode=1;}
finally{
 try{await stopApp();await stopDb();for(const c of all.reverse()){await stopPg(c);await rm(c.root,{recursive:true,force:true});}}
 finally{await rm(bench,{recursive:true,force:true});}
}
