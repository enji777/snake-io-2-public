import {randomBytes} from 'node:crypto';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';

export const matches=Object.freeze(['fixture-game-review-01','fixture-game-review-02']);
export async function makeFixtureDatabase(root){
 const rootSource='../../accounts/postgres-lab/';
 const requirePg=createRequire(new URL(rootSource+'package.json',import.meta.url));
 const {Client}=requirePg('pg');
 const {default:EmbeddedPostgres}=await import(new URL(rootSource+'node_modules/embedded-postgres/dist/index.js',import.meta.url));
 const socket=createServer().listen(0,'127.0.0.1');
 await once(socket,'listening');const port=socket.address().port;
 await new Promise(resolve=>socket.close(resolve));
 const password=randomBytes(24).toString('hex'),opPassword=randomBytes(24).toString('hex');
 const embedded=new EmbeddedPostgres({databaseDir:join(root,'db'),user:'fixture_owner',password,port,persistent:true,
  authMethod:'scram-sha-256',initdbFlags:['--locale=C','--encoding=UTF8'],
  postgresFlags:['-c','listen_addresses=127.0.0.1','-c','unix_socket_directories='],onLog:()=>{}});
 await embedded.initialise();await embedded.start();
 const clients=[];
 const connect=async(user,pass)=>{
  const conn=new Client({user,password:pass,host:'127.0.0.1',port,database:'postgres',statement_timeout:3500,connectionTimeoutMillis:3000});
  conn.on('error',()=>{});
  clients.push(conn);await conn.connect();return conn;
 };
 const dispose=async()=>{
  await Promise.allSettled(clients.map(c=>c.end()));
  await embedded.stop();
 };
 try{
 const owner=await connect('fixture_owner',password),worker=await connect('fixture_owner',password);
 await owner.query(await readFile(new URL(rootSource+'schema.sql',import.meta.url),'utf8'));
 await owner.query(`CREATE ROLE snake_runtime NOLOGIN;
  CREATE ROLE snake_ops_retry_owner NOLOGIN NOINHERIT;
  CREATE ROLE snake_ops_retry_caller NOLOGIN NOINHERIT;
  CREATE ROLE fixture_operator LOGIN PASSWORD '${opPassword}';
  GRANT snake_ops_retry_caller TO fixture_operator;
  REVOKE ALL ON SCHEMA snake_lab FROM PUBLIC; GRANT USAGE ON SCHEMA snake_lab TO snake_runtime;
  REVOKE ALL ON FUNCTION snake_lab.settle_next() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION snake_lab.settle_next() TO snake_runtime;`);
 for(const sql of ['ops-explicit-block-v1.sql','ops-reviewed-retry-v1.sql'])
  await owner.query(await readFile(new URL(rootSource+sql,import.meta.url),'utf8'));
 const operator=await connect('fixture_operator',opPassword);
 await owner.query("INSERT INTO snake_lab.ops_retry_actor_v1 VALUES ('fixture_operator',true)");
 await owner.query('INSERT INTO snake_lab.players VALUES (1,100),(2,100)');
 for(let i=0;i<2;i++){
  const uid=i+1,mid=matches[i];
  const payload=JSON.stringify({arena:'ice',cause:'time',ranking:[{id:'slot'+uid,nick:'Disposable',score:1,rank:1}],
   awards:[{userId:uid,coins:10,seat:'slot'+uid}]});
  await owner.query('SELECT snake_lab.record_match($1,$2)',[mid,payload]);
  await owner.query('UPDATE snake_lab.match_receipts SET ops_block_reason=$2,ops_block_generation=1,attempts=4 WHERE match_id=$1',
   [mid,i===0?'dependency_review':'invariant_review']);
  await owner.query("INSERT INTO snake_lab.ops_retry_clearance_v1 VALUES($1,1,clock_timestamp()+interval '10 minutes')",[mid]);
 }
 await worker.query('SET ROLE snake_runtime');
 let commits=0,commands=0,reads=0;
 const value=async(db,sql,b=[])=>Object.values((await db.query(sql,b)).rows[0])[0];
 const repository={
  retry:async(actor,job)=>{
   assert.equal(actor,'fixture_operator');commands++;
   const decision=await value(operator,'SELECT snake_lab.ops_retry_reviewed_v1($1,$2,$3)',[job.operationId,job.matchId,job.generation]);
   if(decision===null)return null;
   commits++;throw Error('fixture acknowledgement loss after committed SQL');
  },
  readback:async(actor,job)=>{
   assert.equal(actor,'fixture_operator');reads++;
   return value(operator,'SELECT snake_lab.ops_retry_readback_v1($1,$2,$3)',[job.operationId,job.matchId,job.generation]);
  }
 };
 return {repository,dispose,finish:async()=>{
  const balances=async()=>(await owner.query('SELECT balance FROM snake_lab.players ORDER BY id')).rows.map(r=>r.balance);
  const before=await balances(),first=await value(worker,'SELECT snake_lab.settle_next()'),again=await value(worker,'SELECT snake_lab.settle_next()');
  return {commands,commits,reads,before,after:await balances(),matched:first===matches[0],again,
   audit:await value(owner,'SELECT count(*)::int FROM snake_lab.ops_retry_audit_v1'),
   ledger:await value(owner,'SELECT count(*)::int FROM snake_lab.match_ledger'),
   otherBlocked:await value(owner,'SELECT ops_block_reason FROM snake_lab.match_receipts WHERE match_id=$1',[matches[1]])};
 }};
 }catch(error){await dispose();throw error;}
}
