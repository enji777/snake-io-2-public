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
import {canonicalFinal} from '../../match-final.mjs';
import {migrateSQLiteSnapshot} from '../migrate-local.mjs';

const host='127.0.0.1';
const fixed=()=>Date.UTC(2020,0,1,18);
const paid='ack-native-previous-paid';
const pending='ack-native-pending-one';
const seat='owned-native-ack-seat';
const sha=async file=>createHash('sha256').update(await readFile(file)).digest('hex');

test('withheld acknowledgement after real migration COMMIT does not authorize replay or duplicate a pending award',
 {skip:process.env.SNAKE_QA_PG_MIGRATION_ACK!=='1',timeout:30000},async t=>{
 const dir=await mkdtemp(join(tmpdir(),'snake-qa20-commit-ack-'));
 const storage=join(dir,'pg'),file=join(dir,'owner.sqlite'),archive=join(dir,'owned-snapshot.sqlite');
 let cluster,writer,observer,runtime,started=false;
 t.after(async()=>{
  try{await Promise.all([writer?.end(),observer?.end(),runtime?.end()]);}
  finally{try{if(started)await cluster.stop();}finally{await rm(dir,{recursive:true,force:true});}}
 });
 const source=createAccounts({dbPath:file,durableSimulation:true,now:fixed});
 let userId,oldBody,newBody;
 try{
  const req=Readable.from([Buffer.from(JSON.stringify({username:'Owned_Ack_Source',password:'only a local synthetic migration password 8'}))]);
  Object.assign(req,{method:'POST',url:'/api/account/register',headers:{'content-type':'application/json'},socket:{remoteAddress:host}});
  let status,result;
  assert.equal(await source.handle(req,{writeHead(code){status=code;},end(text){result=JSON.parse(text);}}),true);
  assert.equal(status,201);userId=result.id;
  const event=(matchId,score)=>({matchId,arena:'night',cause:'time',ranking:[{id:seat,nick:'Fixture',score,rank:1}],
   awards:[{userId,seat,coins:10}]});
  const start=(matchId,round)=>source.beginTimedMatch({matchId,room:'ABCDEF',round,arena:'night',seed:123,
   rulesVersion:'online-rules-v1',roster:[{seat,account:userId}]});
  start(paid,1);source.commitTimedFinal(event(paid,31));assert.equal(source.drainMatchOutbox(),1);
  start(pending,2);source.commitTimedFinal(event(pending,32));
  oldBody=canonicalFinal(event(paid,31));newBody=canonicalFinal(event(pending,32));
 }finally{source.close();}
 const reader=new DatabaseSync(file,{readOnly:true});
 try{await backup(reader,archive);}finally{reader.close();}
 const sourceHash=await sha(archive);

 const [{default:EmbeddedPostgres},{Client}]=await Promise.all([import('embedded-postgres'),import('pg')]);
 const probe=createServer().listen(0,host);
 await once(probe,'listening');const port=probe.address().port;
 await new Promise((resolve,reject)=>probe.close(error=>error?reject(error):resolve()));
 const runtimePassword=randomBytes(24).toString('hex');
 cluster=new EmbeddedPostgres({user:'snakeqa',password:randomBytes(24).toString('hex'),port,databaseDir:storage,
  persistent:true,authMethod:'scram-sha-256',initdbFlags:['--locale=C','--encoding=UTF8'],
  postgresFlags:['-c','listen_addresses=127.0.0.1','-c','unix_socket_directories='],onLog:()=>{}});
 await cluster.initialise();await cluster.start();started=true;
 writer=cluster.getPgClient('postgres',host);observer=cluster.getPgClient('postgres',host);
 await Promise.all([writer.connect(),observer.connect()]);
 for(const c of [writer,observer]){
  await c.query("SET statement_timeout='5s'");
  assert.deepEqual((await c.query(`SELECT host(inet_server_addr()) AS host,inet_server_port() AS port,
   current_setting('data_directory') AS storage,current_setting('unix_socket_directories') AS sockets,
   current_setting('server_version_num') AS version`)).rows[0],{host,port,storage,sockets:'',version:'170012'});
 }
 async function ddl(name){await writer.query(await readFile(new URL('../'+name,import.meta.url),'utf8'));}
 await ddl('schema.sql');await ddl('account-schema.sql');
 await writer.query("CREATE ROLE snake_runtime NOINHERIT LOGIN PASSWORD '"+runtimePassword+"'");
 await ddl('runtime-grants.sql');
 runtime=new Client({host,port,user:'snake_runtime',password:runtimePassword,database:'postgres',ssl:false,
  connectionTimeoutMillis:4000,statement_timeout:5000});
 await runtime.connect();
 assert.deepEqual((await runtime.query(`SELECT current_user AS role,
  has_table_privilege('snake_lab.match_receipts','INSERT') AS insert_receipt,
  has_table_privilege('snake_lab.match_ledger','INSERT') AS insert_payout,
  has_function_privilege('snake_lab.settle_next()','EXECUTE') AS settle`)).rows[0],
  {role:'snake_runtime',insert_receipt:false,insert_payout:false,settle:true});

 const fingerprint=async()=>({
  wallets:(await observer.query('SELECT id::int,balance::int FROM snake_lab.players ORDER BY id')).rows,
  receipts:(await observer.query('SELECT match_id AS id,payload,settled_at IS NOT NULL AS settled FROM snake_lab.match_receipts ORDER BY id')).rows,
  payouts:(await observer.query('SELECT player_id::int,match_id AS id,coins::int FROM snake_lab.match_ledger ORDER BY id')).rows,
  sequence:(await observer.query('SELECT last_value::int,is_called FROM snake_lab.account_ids')).rows[0],
 });
 assert.deepEqual(await fingerprint(),{wallets:[],receipts:[],payouts:[],sequence:{last_value:1,is_called:false}});
 let engineCommit=false;
 // Deliberately suppress the driver result after a real native COMMIT.
 // Database commit is real; packet loss at the network layer is not simulated.
 await assert.rejects(migrateSQLiteSnapshot(archive,{async query(sql,args){
  const res=await writer.query(sql,args);
  if(sql==='COMMIT'){assert.equal(res.command,'COMMIT');engineCommit=true;throw Error('fixture_commit_ack_withheld');}
  return res;
 }}),{message:'fixture_commit_ack_withheld'});
 assert.equal(engineCommit,true);
 const imported=await fingerprint();
 assert.deepEqual(imported,{
  wallets:[{id:userId,balance:110}],
  receipts:[{id:pending,payload:newBody,settled:false},{id:paid,payload:oldBody,settled:true}],
  payouts:[{player_id:userId,id:paid,coins:10}],
  sequence:{last_value:userId+1,is_called:false},
 });
 // A fresh owner connection sees the real commit, then safely refuses exact
 // replay. Refusal alone would not prove identity for an arbitrary target.
 await assert.rejects(migrateSQLiteSnapshot(archive,observer),{message:'destination_must_be_empty'});
 assert.deepEqual(await fingerprint(),imported);assert.equal(await sha(archive),sourceHash);
 const next=async()=>(await runtime.query('SELECT snake_lab.settle_next() AS id')).rows[0].id;
 assert.equal(await next(),pending);assert.equal(await next(),null);
 const final=await fingerprint();
 assert.deepEqual(final.wallets,[{id:userId,balance:120}]);
 assert.deepEqual(final.payouts,[{player_id:userId,id:pending,coins:10},{player_id:userId,id:paid,coins:10}]);
 assert.deepEqual(final.receipts,imported.receipts.map(row=>({...row,settled:true})));
 assert.deepEqual(final.sequence,imported.sequence);
 assert.equal(await sha(archive),sourceHash);
});
