import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Readable} from 'node:stream';
import {backup,DatabaseSync} from 'node:sqlite';
import {createAccounts} from '../../accounts.mjs';
import {migrateSQLiteSnapshot} from '../migrate-local.mjs';
import {captureMigrationReference,reconcileMigrationTarget} from './migration-reconcile.mjs';

const host='127.0.0.1';
const fixed=()=>Date.UTC(2020,0,1,18);
const matchId='native-reference-pending-one';
const seat='owned-native-ack-seat';
const sha=async file=>createHash('sha256').update(await readFile(file)).digest('hex');

test('offline reconciliation requires trusted provenance and matches an ambiguous native commit without ordinary writes',
 {skip:process.env.SNAKE_QA_PG_MIGRATION_RECONCILE!=='1',timeout:45000},async t=>{
 const dir=await mkdtemp(join(tmpdir(),'snake-qa20-reconcile-'));
 const file=join(dir,'owner.sqlite'),archive=join(dir,'snapshot.sqlite');
 const cleanups=[];
 t.after(async()=>{try{for(const cleanup of cleanups.reverse())await cleanup();}
                   finally{await rm(dir,{recursive:true,force:true});}});
 const source=createAccounts({dbPath:file,durableSimulation:true,now:fixed});
 try{
  const req=Readable.from([Buffer.from(JSON.stringify({username:'Owned_Reconcile',password:'only a local synthetic migration password 9'}))]);
  Object.assign(req,{method:'POST',url:'/api/account/register',headers:{'content-type':'application/json'},socket:{remoteAddress:host}});
  let status,result;
  assert.equal(await source.handle(req,{writeHead(code){status=code;},end(text){result=JSON.parse(text);}}),true);
  assert.equal(status,201);
  source.beginTimedMatch({matchId,room:'ABCDEF',round:1,arena:'night',seed:123,rulesVersion:'online-rules-v1',
   roster:[{seat,account:result.id}]});
  source.commitTimedFinal({matchId,arena:'night',cause:'time',ranking:[{id:seat,nick:'Fixture',score:31,rank:1}],
   awards:[{userId:result.id,seat,coins:10}]});
 }finally{source.close();}
 const reader=new DatabaseSync(file,{readOnly:true});
 try{await backup(reader,archive);}finally{reader.close();}
 const sourceSha256=await sha(archive);

 const {default:EmbeddedPostgres}=await import('embedded-postgres');
 async function native(name){
  const directory=join(dir,name),database='postgres';
  const probe=createServer().listen(0,host);
  await once(probe,'listening');const port=probe.address().port;
  await new Promise((resolve,reject)=>probe.close(error=>error?reject(error):resolve()));
  const cluster=new EmbeddedPostgres({user:'snakeqa',password:randomBytes(24).toString('hex'),port,databaseDir:directory,
   persistent:true,authMethod:'scram-sha-256',initdbFlags:['--locale=C','--encoding=UTF8'],
   postgresFlags:['-c','listen_addresses=127.0.0.1','-c','unix_socket_directories='],onLog:()=>{}});
  await cluster.initialise();await cluster.start();cleanups.push(()=>cluster.stop());
  const c=cluster.getPgClient(database,host);await c.connect();cleanups.push(()=>c.end());
  await c.query("SET statement_timeout='5s'");
  for(const name of ['schema.sql','account-schema.sql'])
   await c.query(await readFile(new URL('../'+name,import.meta.url),'utf8'));
  return {c,owner:{host,port,directory,database}};
 }
 const rehearsal=await native('rehearsal');
 const completed=await migrateSQLiteSnapshot(archive,rehearsal.c);
 assert.deepEqual(completed,{accounts:1,cosmetics:0,ledger:1,finals:0,pending:1,sessionsImported:0});
 const reference=await captureMigrationReference(rehearsal.c,{owner:rehearsal.owner,sourceSha256});
 const target=await native('selected-target');
 const inputs={owner:target.owner,sourceSha256,reference};
 const observed=[];
 const readOnly={getTransactionStatus:()=>target.c.getTransactionStatus(),async query(sql){
  observed.push(sql);
  assert.match(sql,/^(BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY$|SELECT |ROLLBACK$)/);
  return target.c.query(sql);
 }};
 const compare=(overrides={})=>reconcileMigrationTarget(readOnly,{...inputs,...overrides});
 assert.deepEqual(await compare({reference:null}),{status:'unresolved',reason:'reference_provenance_mismatch'});
 assert.deepEqual(await compare({sourceSha256:'0'.repeat(64)}),
  {status:'unresolved',reason:'reference_provenance_mismatch'});
 assert.deepEqual(await compare({reference:{...reference,codeSha256:'0'.repeat(64)}}),
  {status:'unresolved',reason:'reference_provenance_mismatch'});
 assert.deepEqual(await compare({owner:rehearsal.owner}),{status:'unresolved',reason:'target_not_independent'});
 assert.deepEqual(observed,[]);
 await target.c.query('BEGIN');
 try{
  assert.deepEqual(await compare(),{status:'unresolved',reason:'observation_failed'});
  assert.equal(target.c.getTransactionStatus(),'T','foreign transaction must not be rolled back');
  assert.deepEqual(observed,[]);
 }finally{await target.c.query('ROLLBACK');}
 const absent=await compare();
 assert.equal(absent.status,'unresolved');assert.equal(absent.reason,'state_mismatch');
 assert.ok(absent.sections.includes('match_receipts'));assert.ok(absent.sections.includes('account_ids'));
 const adapter={async query(sql,args){
  const result=await target.c.query(sql,args);
  if(sql==='COMMIT'){assert.equal(result.command,'COMMIT');throw Error('fixture_withheld_acknowledgement');}
  return result;
 }};
 await assert.rejects(migrateSQLiteSnapshot(archive,adapter),{message:'fixture_withheld_acknowledgement'});
 assert.deepEqual(await compare(),{status:'matches_reference'});
 const altered=structuredClone(reference);altered.fingerprints.match_receipts='0'.repeat(64);
 assert.deepEqual(await compare({reference:altered}),
  {status:'unresolved',reason:'state_mismatch',sections:['match_receipts']});
 assert.deepEqual(await compare({owner:{...target.owner,port:rehearsal.owner.port}}),
  {status:'unresolved',reason:'observation_failed'});
 assert.deepEqual(await compare(),{status:'matches_reference'});
 assert.equal(observed.filter(sql=>sql==='ROLLBACK').length,observed.filter(sql=>sql.startsWith('BEGIN')).length);
 assert.equal(await sha(archive),sourceSha256);
});
