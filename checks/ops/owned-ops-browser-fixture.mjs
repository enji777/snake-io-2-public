import {randomBytes,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
const requirePg=createRequire(new URL('../../accounts/postgres-lab/package.json',import.meta.url));
const {default:EmbeddedPostgres}=await import(new URL('../../accounts/postgres-lab/node_modules/embedded-postgres/dist/index.js',import.meta.url));
const {Client}=requirePg('pg');
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer as netServer} from 'node:net';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openOwnedPostgresStagingLab} from '../../staging/persistent-lab.mjs';
import {digest} from '../../staging/gate.mjs';

const pass='owned-browser-fixture-game';
const account={username:'Gated_Drain_QA',password:'only-a-test-graceful-drain-927'};
const cookie=r=>r.headers['set-cookie'][0].split(';')[0];
async function fixture(t){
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
 for(const name of ['schema.sql','account-schema.sql'])await db.query(await readFile(new URL('../../accounts/postgres-lab/'+name,import.meta.url),'utf8'));
 await db.query("CREATE ROLE snake_runtime NOINHERIT LOGIN PASSWORD '"+password+"'");
 for(const name of ['runtime-grants.sql','lifecycle-v1.sql','ops-abort-diagnostics-v1.sql','ops-explicit-block-v1.sql'])await db.query(await readFile(new URL('../../accounts/postgres-lab/'+name,import.meta.url),'utf8'));
 return {directory,port,origin,tls:{key,cert},codeHash:digest(pass),cleanup,db,owned:{
  root:directory,postmaster:embedded.process,port:pgPort,database,password}};
}

async function start(f,{seconds=.7,countdown=.12,ops=true}={}){
 const options={owned:f.owned,codeHash:f.codeHash,publicOrigin:f.origin,
  tls:f.tls,abortDiagnostics:true,blockDiagnostics:true,roundOptions:{seconds,countdown},onAuthorityLost:()=>{f.lost=true;},
  ...(ops?{operatorCodeHash:digest('owned-browser-fixture-ops')}:{})};
 const lab=await openOwnedPostgresStagingLab(options);
 f.cleanup.push(()=>lab.stop());
 assert.throws(()=>lab.listen(f.port,'0.0.0.0'),{message:'owned_stage_lab_loopback_bind_required'});
 assert.throws(()=>lab.listen(0,'127.0.0.1'),{message:'owned_stage_lab_tls_port_required'});
 lab.listen(f.port,'127.0.0.1');await once(lab,'listening');

 return lab;
}
const tasks=[];
function cleanup(){
 return (async()=>{let failure;
  for(const stop of tasks.reverse())try{await stop();}catch(e){failure??=e;}
  if(failure)throw failure;
 })();
}
const f=await fixture({after:fn=>tasks.push(fn)});
try{
 await start(f,{seconds:5,countdown:.2});
 await f.db.query(`INSERT INTO snake_lab.match_receipts(match_id,payload,retry_at,attempts) VALUES
  ('private-fixture-waiting','private-fixture-payload',clock_timestamp()+interval '60 minutes',0),
  ('private-fixture-review','private-fixture-payload',clock_timestamp()+interval '60 minutes',3)`);
 await f.db.query(`INSERT INTO snake_lab.match_receipts(match_id,payload,retry_at,attempts,ops_block_generation,ops_block_reason) VALUES
  ('private-block-financial-fixture','private-fixture-payload',clock_timestamp(),0,1,'invariant_review'),
  ('private-block-dependency-fixture','private-fixture-payload',clock_timestamp(),5,1,'dependency_review')`);
 await f.db.query(`INSERT INTO snake_lab.match_lifecycle_v1(match_id,authority,start_payload,state,started_at,abort_reason) VALUES
  ('private-restart-fixture',$1,'private-synthetic-payload','aborted',clock_timestamp(),'server_restart'),
  ('private-roster-fixture',$1,'private-synthetic-payload','aborted',clock_timestamp(),'roster_changed'),
  ('private-old-fixture',$1,'private-synthetic-payload','aborted',clock_timestamp()-interval '2 days','server_restart')`,[randomUUID()]);
 const stop=async()=>{
  try{
   const {rows:[db]}=await f.db.query(`SELECT
    (SELECT array_agg(balance ORDER BY id) FROM snake_lab.players) AS balances,
    (SELECT count(*)::int FROM snake_lab.match_ledger WHERE coins=10) AS ledger,
    (SELECT array_agg(attempts ORDER BY attempts) FROM snake_lab.match_receipts WHERE settled_at IS NULL) AS attempts,
    (SELECT count(*)::int FROM snake_lab.match_lifecycle_v1 WHERE state='aborted') AS aborted,
    (SELECT count(*)::int FROM snake_lab.match_receipts WHERE settled_at IS NULL AND ops_block_reason IS NOT NULL AND ops_block_generation=1) AS blocked`);
   console.log(JSON.stringify(db));assert.notEqual(f.lost,true);
  }finally{await cleanup();}
 };
 process.stdin.once('data',()=>{process.stdin.pause();void stop().catch(e=>{console.error(e.message);process.exitCode=1;});});
 console.log(f.origin);
}catch(e){await cleanup();throw e;}
