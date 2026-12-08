import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {openVerifiedPostgresRuntime,verifyPostgresTargetOnly} from './postgres-lab/hosted-pg-transport.mjs';

const cfg={endpointHost:'127.0.0.1',port:5432,tlsServerName:'pg.snake.test',
 database:'snake_fixture',password:'only-test-password',
 caPem:'-----BEGIN CERTIFICATE-----\nfixture\n-----END CERTIFICATE-----',accountEconomyProfile:'demo-v1'};
const verified={encrypted:true,authorized:true,getProtocol:()=> 'TLSv1.3'};
function fixture({socket=verified,connectError,identity={database:cfg.database,role:'snake_runtime',session:'snake_runtime',restricted:true,durable:true}}={}){
 const log=[];
 class Client extends EventEmitter{
  constructor(params){super();this.params=params;this.connection={stream:socket};log.push(['client',params]);}
  async connect(){log.push('connect');if(connectError)throw connectError;}
  async end(){log.push('end');}
  async query(sql){
   log.push(['query',sql]);
   if(sql.includes('current_database()'))return {rows:[identity]};
   if(sql.includes(' AS installed'))return {rows:[{installed:true,fenced:true}]};
   if(sql.includes(' AS present'))return {rows:[{present:true}]};
   if(sql.includes(' AS profile'))return {rows:[{profile:'demo-v1'}]};
   return {rows:[]};
  }
 }
 class Pool{
  constructor(params){log.push('pool');this.params=params;this.totalCount=0;}
 }
 return {Client,Pool,log};
}

test('hosted PG transport uses its own TLS probe before handing off a fresh pool',async()=>{
 const context=fixture();
 const pool=await openVerifiedPostgresRuntime(cfg,context);
 const {params}=pool;
 assert.equal(params.ssl.rejectUnauthorized,true);
 assert.equal(params.ssl.minVersion,'TLSv1.2');
 assert.equal(params.ssl.servername,'pg.snake.test');
 assert.equal(params.ssl.checkServerIdentity('wrong.driver.host',{subjectaltname:'DNS:pg.snake.test'}),undefined);
 assert.ok(params.ssl.checkServerIdentity('pg.snake.test',{subjectaltname:'DNS:wrong.example.test'}) instanceof Error);
 assert.equal(params.host,'127.0.0.1');assert.equal(params.sslnegotiation,'postgres');
 assert.equal(params.connectionString,undefined); assert.equal(pool.totalCount,0);
 assert.deepEqual(context.log.slice(-3),[['query','ROLLBACK'],'end','pool']);
 const verify=client=>new Promise((resolve,reject)=>params.verify(client,error=>error?reject(error):resolve()));
 await verify(new context.Client(params));
 const downgraded=new context.Client(params);
 downgraded.connection.stream={...verified,authorized:false};
 await assert.rejects(verify(downgraded),/postgres_transport_unverified/);
 const wrongTarget=fixture({identity:{database:'other_synthetic'}});
 await assert.rejects(verify(new wrongTarget.Client(params)),/postgres_target_preflight_failed/);
 const disconnecting=new context.Client(params),pending=verify(disconnecting);
 disconnecting.emit('error',new Error('synthetic PG connection loss'));
 await assert.rejects(pending,/postgres_transport_unverified/);
 assert.equal(disconnecting.listenerCount('error'),0);
});

test('hosted PG transport rejects raw options or driver failures without exposing a secret or opening a pool',async()=>{
 for(const bad of [{...cfg,connectionString:'postgres://wrong'},
  {...cfg,endpointHost:'other.pg.test'},{...cfg,tlsServerName:'127.0.0.1'},
  {...cfg,password:''},{...cfg,caPem:''},{...cfg,accountEconomyProfile:'typo'}]){
  const context=fixture();
  await assert.rejects(openVerifiedPostgresRuntime(bad,context),/^Error: postgres_transport_configuration_invalid$/);
  assert.deepEqual(context.log,[]);
 }
 for(const [options,code] of [
  [{connectError:new Error('do-not-print-fixture-secret')},'postgres_transport_unverified'],
  [{socket:{...verified,getProtocol:()=> 'TLSv1.1'}},'postgres_transport_unverified'],
  [{identity:{database:'another_synthetic'}},'postgres_target_preflight_failed']
 ]){
  const context=fixture(options);
  await assert.rejects(openVerifiedPostgresRuntime(cfg,context),new RegExp('^Error: '+code+'$'));
  assert.equal(context.log.at(-1),'end');
  assert.ok(!context.log.includes('pool'));
 }
});

test('target-only verification opens and closes one read-only client and never accesses a pool',async()=>{
 const context=fixture();
 const driver={Client:context.Client,get Pool(){assert.fail('preflight accessed pool');}};
 const checked=await verifyPostgresTargetOnly(cfg,driver);
 assert.deepEqual(checked,{storage:'postgres',accountEconomyProfile:'demo-v1'});
 const queries=context.log.filter(row=>Array.isArray(row)&&row[0]==='query').map(row=>row[1]);
 assert.equal(queries[0],'BEGIN READ ONLY'); assert.equal(queries.at(-1),'ROLLBACK');
 assert.ok(queries.slice(1,-1).every(q=>q.startsWith('SELECT')||q.startsWith('SET LOCAL')));
 assert.equal(context.log.filter(row=>Array.isArray(row)&&row[0]==='client').length,1);
 assert.equal(context.log.at(-1),'end');
 const wrong=fixture({identity:{database:'other_synthetic'}});
 await assert.rejects(verifyPostgresTargetOnly(cfg,{Client:wrong.Client}),/^Error: postgres_target_preflight_failed$/);
 assert.equal(wrong.log.at(-1),'end');
});
