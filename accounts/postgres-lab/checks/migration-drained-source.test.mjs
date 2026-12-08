import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {DatabaseSync,backup} from 'node:sqlite';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Readable} from 'node:stream';
import {createAccounts} from '../../accounts.mjs';
import {migrateSQLiteSnapshot} from '../migrate-local.mjs';

const matchIds={first:'legacy-final-01',second:'legacy-active-02'};
const seat='synthetic-seat-01';
const accountProof='synthetic-local-password-771';
const bytes=async file=>createHash('sha256').update(await readFile(file)).digest('hex');
const now=()=>Date.UTC(2031,0,1,23,59,45);
const lifecycle='match_lifecycle_v1';

async function seedAccount(accounts){
 const req=Readable.from([Buffer.from(JSON.stringify({username:'Cutover_Fixture',password:accountProof}))]);
 Object.assign(req,{method:'POST',url:'/api/account/register',headers:{'content-type':'application/json'},socket:{remoteAddress:'127.0.0.1'}});
 let status,result;
 const res={writeHead(code){status=code;},end(body){result=JSON.parse(body);}};
 assert.equal(await accounts.handle(req,res),true);
 assert.equal(status,201);
 return result.id;
}
async function fixture(t,{durableSimulation=false}={}){
 const dir=await mkdtemp(join(tmpdir(),'snake-migration-drained-source-'));
 const file=join(dir,'owner.sqlite');
 const accounts=createAccounts({dbPath:file,durableSimulation,now});
 t.after(async()=>{try{accounts.close();}finally{await rm(dir,{recursive:true,force:true});}});
 const userId=await seedAccount(accounts);
 const final=matchId=>({matchId,arena:'night',cause:'time',ranking:[{id:seat,nick:'Fixture',score:1,rank:1}],awards:[{userId,seat,coins:10}]});
 const start=(matchId,round)=>accounts.beginTimedMatch({matchId,room:'ABCDEF',round,arena:'night',seed:123,
  rulesVersion:'online-rules-v1',roster:[{seat,account:userId}]});
 return {dir,file,accounts,final,start,userId};
}
async function inspectSnapshot(source,copy){
 const writer=new DatabaseSync(source,{readOnly:true});
 try{await backup(writer,copy);}finally{writer.close();}
}
function withReadOnly(file,verify){
 const db=new DatabaseSync(file,{readOnly:true});
 try{return verify(db);}finally{db.close();}
}
// The source and backup are real SQLite. The target intentionally is a SQL
// observer, to assert transaction admission without opening PostgreSQL.
function observeTarget(){
 const phase=[],receipts=[],wallets=[];
 return {phase,receipts,wallets,client:{
  async query(sql,args=[]){
   const normalized=sql.trim().replace(/\s+/g,' ');
   if(normalized.startsWith('SELECT inet_server_addr')){
    phase.push('loopback_probe');
    return {rows:[{address:'127.0.0.1'}]};
   }
   if(normalized.startsWith('SELECT EXISTS')){
    phase.push('check_empty');
    return {rows:[{has_data:false}]};
   }
   phase.push(normalized);
   if(normalized.startsWith('INSERT INTO snake_lab.match_receipts('))
    receipts.push({id:args[0],settled:/\bsettled_at\)/.test(normalized),payload:JSON.parse(args[1])});
   if(normalized.startsWith('INSERT INTO snake_lab.players('))wallets.push(args);
   return {rows:[]};
  }
 }};
}

test('consistent active SQLite backup is refused before target BEGIN; drained backup stages both legacy finals',async t=>{
 const {dir,file,accounts,final,start,userId}=await fixture(t,{durableSimulation:true});
 const early=join(dir,'early.sqlite'),complete=join(dir,'drained.sqlite');
 const {first,second}=matchIds;
 start(first,1);accounts.commitTimedFinal(final(first));
 start(second,2);
 await inspectSnapshot(file,early);
 assert.equal(withReadOnly(early,db=>db.prepare("SELECT match_id FROM match_lifecycle_v1 WHERE state='started'").get().match_id),second);
 const hashBefore=await bytes(early),unsafe=observeTarget();
 await assert.rejects(migrateSQLiteSnapshot(early,unsafe.client),{message:'source_matches_in_progress'});
 assert.deepEqual(unsafe.phase,['loopback_probe']);
 assert.deepEqual(unsafe.receipts,[]);
 assert.deepEqual(unsafe.wallets,[]);
 assert.equal(await bytes(early),hashBefore);

 accounts.commitTimedFinal(final(second));
 assert.equal(accounts.drainMatchOutbox(),2);
 await inspectSnapshot(file,complete);
 const safe=observeTarget(),completeHash=await bytes(complete);
 assert.deepEqual(await migrateSQLiteSnapshot(complete,safe.client),{
  accounts:1,cosmetics:0,ledger:3,finals:2,pending:0,sessionsImported:0,
 });
 assert.ok(safe.phase.includes('BEGIN'));
 assert.equal(safe.phase.at(-1),'COMMIT');
 assert.deepEqual(safe.receipts.map(({id,settled})=>({id,settled})).sort((a,b)=>a.id.localeCompare(b.id)),
  [{id:second,settled:true},{id:first,settled:true}]);
 assert.ok(safe.receipts.every(row=>!Object.hasOwn(row.payload,'rewardPolicy')));
 assert.deepEqual(safe.wallets,[[userId,120]]);
 assert.equal(await bytes(complete),completeHash);
});

test('older snapshots without lifecycle tables still stage pending legacy receipts',async t=>{
 const {dir,file,accounts,final,userId}=await fixture(t);
 accounts.enqueueMatch(final(matchIds.first));
 const prior=join(dir,'legacy.sqlite');
 await inspectSnapshot(file,prior);
 assert.equal(withReadOnly(prior,db=>db.prepare('SELECT type FROM sqlite_schema WHERE name=?').get(lifecycle)),undefined);
 const target=observeTarget();
 assert.deepEqual(await migrateSQLiteSnapshot(prior,target.client),{
  accounts:1,cosmetics:0,ledger:1,finals:0,pending:1,sessionsImported:0,
 });
 assert.equal(target.phase.at(-1),'COMMIT');
 assert.deepEqual(target.receipts.map(({id,settled})=>({id,settled})),[{id:matchIds.first,settled:false}]);
 assert.deepEqual(target.wallets,[[userId,100]]);
});

test('with no open lifecycle a durable final may remain pending, and an aborted start adds no payout',async t=>{
 const {dir,file,accounts,final,start,userId}=await fixture(t,{durableSimulation:true});
 start(matchIds.first,1);accounts.commitTimedFinal(final(matchIds.first));
 start(matchIds.second,2);accounts.abortTimedStart(matchIds.second);
 const snapshot=join(dir,'resolved.sqlite');
 await inspectSnapshot(file,snapshot);
 const target=observeTarget();
 const imported=await migrateSQLiteSnapshot(snapshot,target.client);
 assert.equal(imported.pending,1);assert.equal(imported.finals,0);
 assert.equal(target.phase.at(-1),'COMMIT');
 assert.deepEqual(target.receipts.map(({id,settled})=>({id,settled})),[{id:matchIds.first,settled:false}]);
 assert.deepEqual(target.wallets,[[userId,100]]);
});

test('a same-name view or incompatible table is not mistaken for a pre-lifecycle archive',async t=>{
 const {dir,file}=await fixture(t);
 const layouts=[
  "CREATE VIEW MATCH_LIFECYCLE_V1 AS SELECT 'final' AS state",
  "CREATE TABLE match_lifecycle_v1(state TEXT NOT NULL) STRICT",
  "CREATE TABLE match_lifecycle_members_v1(account INTEGER) STRICT",
 ];
 for(let index=0;index<layouts.length;index++){
  const copy=join(dir,'invalid-'+index+'.sqlite');
  await inspectSnapshot(file,copy);
  const writer=new DatabaseSync(copy);
  try{writer.exec(layouts[index]);}finally{writer.close();}
  const target=observeTarget(),hashBefore=await bytes(copy);
  await assert.rejects(migrateSQLiteSnapshot(copy,target.client),{message:'source_lifecycle_schema_invalid'});
  assert.deepEqual(target.phase,['loopback_probe']);
  assert.equal(await bytes(copy),hashBefore);
 }
});

test('owned native PostgreSQL target is unchanged on active snapshot, then accepts both drained legacy finals',
 {skip:process.env.SNAKE_QA_PG_DRAINED_SOURCE!=='1',timeout:30000},async t=>{
 const {dir,file,accounts,final,start,userId}=await fixture(t,{durableSimulation:true});
 const {first,second}=matchIds;
 const early=join(dir,'native-early.sqlite'),complete=join(dir,'native-drained.sqlite');
 start(first,1);accounts.commitTimedFinal(final(first));start(second,2);
 await inspectSnapshot(file,early);
 const {default:EmbeddedPostgres}=await import('embedded-postgres');
 const host='127.0.0.1';
 const portProbe=createServer().listen(0,host);
 await once(portProbe,'listening');
 const port=portProbe.address().port;
 await new Promise(resolve=>portProbe.close(resolve));
 const pgRoot=await mkdtemp(join(tmpdir(),'snake-migration-drained-pg-'));
 const storage=join(pgRoot,'db');
 const pg=new EmbeddedPostgres({user:'snakeqa',password:randomBytes(24).toString('hex'),port,databaseDir:storage,
  persistent:true,authMethod:'scram-sha-256',initdbFlags:['--locale=C','--encoding=UTF8'],
  postgresFlags:['-c','listen_addresses=127.0.0.1','-c','unix_socket_directories='],onLog:()=>{}});
 let owner,started=false;
 t.after(async()=>{
  try{await owner?.end();}finally{if(started)await pg.stop();}
  await rm(pgRoot,{recursive:true,force:true});
 });
 await pg.initialise();await pg.start();started=true;
 owner=pg.getPgClient('postgres',host);await owner.connect();
 await owner.query("SET statement_timeout='5s'");
 const selected=(await owner.query(`SELECT host(inet_server_addr()) AS host,inet_server_port() AS port,
  current_setting('data_directory') AS root,current_setting('unix_socket_directories') AS sockets,
  current_setting('server_version_num') AS version`)).rows[0];
 assert.equal(selected.host,host);assert.equal(selected.port,port);assert.equal(selected.root,storage);
 assert.equal(selected.sockets,'');assert.match(selected.version,/^17[0-9]{4}$/);
 for(const name of ['schema.sql','account-schema.sql'])
  await owner.query(await readFile(new URL('../'+name,import.meta.url),'utf8'));
 const tally=async()=>((await owner.query(`SELECT
  (SELECT count(*)::int FROM snake_lab.players) players,
  (SELECT count(*)::int FROM snake_lab.account_profile) profiles,
  (SELECT count(*)::int FROM snake_lab.login_session) sessions,
  (SELECT count(*)::int FROM snake_lab.match_receipts) receipts,
  (SELECT count(*)::int FROM snake_lab.match_ledger) payouts,
  (SELECT last_value::int FROM snake_lab.account_ids) next_account,
  (SELECT is_called FROM snake_lab.account_ids) sequence_called`)).rows[0]);
 const before=await tally(),sourceBefore=await bytes(early),queries=[];
 assert.deepEqual(before,{players:0,profiles:0,sessions:0,receipts:0,payouts:0,next_account:1,sequence_called:false});
 await assert.rejects(migrateSQLiteSnapshot(early,{query(sql,args){
  queries.push(sql);return owner.query(sql,args);
 }}),{message:'source_matches_in_progress'});
 assert.deepEqual(queries,['SELECT inet_server_addr()::text AS address']);
 assert.deepEqual(await tally(),before);
 assert.equal(await bytes(early),sourceBefore);

 accounts.commitTimedFinal(final(second));assert.equal(accounts.drainMatchOutbox(),2);
 await inspectSnapshot(file,complete);
 const imported=await migrateSQLiteSnapshot(complete,owner);
 assert.deepEqual(imported,{accounts:1,cosmetics:0,ledger:3,finals:2,pending:0,sessionsImported:0});
 assert.deepEqual(await tally(),{players:1,profiles:1,sessions:0,receipts:2,payouts:2,next_account:userId+1,sequence_called:false});
 assert.deepEqual((await owner.query(`SELECT match_id AS id,payload::jsonb ? 'rewardPolicy' AS tagged,
  settled_at IS NOT NULL AS settled FROM snake_lab.match_receipts ORDER BY match_id`)).rows,
  [{id:second,tagged:false,settled:true},{id:first,tagged:false,settled:true}]);
 assert.equal((await owner.query('SELECT balance FROM snake_lab.players WHERE id=$1',[userId])).rows[0].balance,120);
});
