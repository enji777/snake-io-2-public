import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {mkdir,mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const HOST='127.0.0.1';
const OPT_IN=process.env.SNAKE_QA_PG_MIGRATION_ATOMICITY==='1';
const DATA_TABLES=[
 'account_event','account_profile','login_session','match_history','match_ledger','match_outcome',
 'match_receipts','owned_cosmetic','players',
];
const secret='owned synthetic atomic migration passphrase';
const credentials=username=>({username,password:secret});

async function bind(server){
 const listening=once(server,'listening');
 server.listen(0,HOST);
 await listening;
 return server.address().port;
}
const close=server=>new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
const stop=async app=>{if(app)await app.stop();};
const scalar=async(c,sql)=>Object.values((await c.query(sql)).rows[0])[0];
async function sourceByteSnapshot(dir){
 const names=await readdir(dir,{withFileTypes:true});
 assert.ok(names.some(f=>f.name==='source.sqlite')&&names.every(f=>f.isFile()&&
  ['source.sqlite','source.sqlite-wal','source.sqlite-shm'].includes(f.name)));
 // A SQLite read-only WAL connection may recreate transient SHM and an
 // empty WAL companion. Require zero WAL content and compare all main
 // database bytes instead of treating process-local WAL metadata as data.
 const wal=names.find(f=>f.name==='source.sqlite-wal');
 if(wal)assert.equal((await readFile(join(dir,wal.name))).length,0);
 return createHash('sha256').update(await readFile(join(dir,'source.sqlite'))).digest('hex');
}
async function destinationState(c){
 const tables={};
 for(const table of DATA_TABLES){
  const key=table==='players'?'id':null;
  tables[table]=(await c.query('SELECT * FROM snake_lab.'+table+(key?' ORDER BY '+key:''))).rows
   .map(row=>JSON.stringify(row)).toSorted();
 }
 const sequence=(await c.query('SELECT last_value::int,is_called FROM snake_lab.account_ids')).rows[0];
 return {tables,sequence};
}
function assertSamePrivateSnapshot(before,after){
 assert.equal(JSON.stringify(before)===JSON.stringify(after),true,'private fixture snapshot changed');
}
async function start(accounts){
 const {makeUnifiedServer}=await import('../../../server.mjs');
 let fault=false;
 const app=makeUnifiedServer({accounts,onError:()=>{fault=true;}});
 try{
  const origin='http://'+HOST+':'+await bind(app);
  const request=async(path,{cookie,data}={})=>{
   const res=await fetch(origin+'/api/account/'+path,{method:data?'POST':'GET',headers:{...(cookie?{cookie}:{}),
    ...(data?{'content-type':'application/json'}:{})},body:data?JSON.stringify(data):undefined,
    signal:AbortSignal.timeout(6000),redirect:'error'});
   return {status:res.status,body:await res.json(),cookie:res.headers.getSetCookie()?.[0]?.split(';')[0]};
  };
  return {app,request,fault:()=>fault};
 }catch(error){await stop(app);throw error;}
}
async function auth(service,verb,name){
 const {status,body,cookie}=await service.request(verb,{data:credentials(name)});
 assert.equal(status,verb==='login'?200:201);
 assert.ok(cookie&&typeof body.id==='number');
 return {id:body.id,cookie};
}
function final(matchId,a,b,duo){
 const first='owned-driver-first',second='owned-driver-second';
 return {matchId,arena:duo?'ice':'night',cause:'time',
  ranking:[{id:first,nick:'Synthetic first',score:duo?17:14,rank:1},{id:second,nick:'Synthetic second',score:4,rank:2}],
  awards:[{userId:a.id,coins:10,seat:first},...(duo?[{userId:b.id,coins:10,seat:second}]:[])]};
}

test('owned native SQLite migration rolls every staged write back after deferred failure and then retries once',
 {skip:!OPT_IN,timeout:45000},async t=>{
 const [{default:EmbeddedPostgres},{Pool},{createAccounts},{makePostgresAccounts},{migrateSQLiteSnapshot}]=await Promise.all([
  import('embedded-postgres'),import('pg'),import('../../accounts.mjs'),import('../postgres-accounts.mjs'),import('../migrate-local.mjs')
 ]);
 const root=await mkdtemp(join(tmpdir(),'snake-pg-migration-atomicity-owned-'));
 const sourceDir=join(root,'closed-source'),sourcePath=join(sourceDir,'source.sqlite');
 await mkdir(sourceDir);
 const actorA='Local_Atomic_MigrationA',actorB='Local_Atomic_MigrationB';
 let from,to,owner,db,started=false;
 t.after(async()=>{
  let failed=false;
  for(const action of [()=>stop(from?.app),()=>stop(to?.app),()=>owner?.end(),()=>started?db.stop():null]){
   try{await action();}catch{failed=true;}
  }
  assert.equal(failed,false,'owned fixture shutdown');
  await rm(root,{force:true,recursive:true});
 });
 let sourceFault=false;
 const source=createAccounts({dbPath:sourcePath,onError:()=>{sourceFault=true;}});
 from=await start(source);
 const a=await auth(from,'register',actorA),b=await auth(from,'register',actorB);
 const own={cookie:a.cookie},other={cookie:b.cookie};
 const buy=await from.request('buy',{...own,data:{
  itemId:'mint',expectedAccount:a.id,expectedPrice:60,requestId:'local-migration-owned-mint'
 }});
 assert.equal(buy.status,200);assert.equal(buy.body.balance,40);
 assert.equal((await from.request('equip',{...own,data:{itemId:'mint'}})).status,200);
 assert.deepEqual(source.settleMatch(final('atomic-closed-match-one',a,b,true)),{applied:true});
 assert.deepEqual(source.settleMatch(final('atomic-closed-match-two',a,b,false)),{applied:true});
 const sourceA=(await from.request('me',own)).body;
 const sourceB=(await from.request('me',other)).body;
 assert.deepEqual([sourceA.balance,sourceB.balance],[60,110]);
 assert.equal(sourceA.equipped,'mint');assert.deepEqual(sourceA.inventory,['mint']);
 assert.deepEqual([sourceA.recentMatches.length,sourceB.recentMatches.length],[2,1]);
 assert.equal(from.fault()||sourceFault,false);
 await from.app.stop();from=null;
 const sourceBefore=await sourceByteSnapshot(sourceDir);

 const probe=createServer(),dbPort=await bind(probe);await close(probe);
 const password=randomBytes(24).toString('hex'),runtimePassword=randomBytes(24).toString('hex');
 db=new EmbeddedPostgres({user:'snakeqa',password,port:dbPort,databaseDir:join(root,'db'),persistent:true,
  authMethod:'scram-sha-256',initdbFlags:['--locale=C','--encoding=UTF8'],
  postgresFlags:['-c','listen_addresses=127.0.0.1','-c','unix_socket_directories='],
  onLog:()=>{},onError:()=>{}
 });
 await db.initialise();await db.start();started=true;
 owner=db.getPgClient('postgres',HOST);await owner.connect();
 await owner.query("SET statement_timeout='5s'");
 const native=(await owner.query("SELECT host(inet_server_addr()) AS host,inet_server_port() AS port,current_setting('data_directory') AS root,current_setting('server_version_num') AS version")).rows[0];
 assert.equal(native.host,HOST);assert.equal(native.port,dbPort);
 assert.equal(native.root,join(root,'db'));assert.match(native.version,/^17[0-9]{4}$/);
 async function ddl(file){await owner.query(await readFile(new URL('../'+file,import.meta.url),'utf8'));}
 await ddl('schema.sql');await ddl('account-schema.sql');
 await owner.query("CREATE ROLE snake_runtime NOINHERIT LOGIN PASSWORD '"+runtimePassword+"'");
 for(const file of ['runtime-grants.sql','password-kdf-v1.sql','session-epoch-v1.sql'])await ddl(file);
 const clean=await destinationState(owner);
 assert.ok(Object.values(clean.tables).every(rows=>rows.length===0));
 assert.deepEqual(clean.sequence,{last_value:1,is_called:false});

 // DEFERRABLE INITIALLY DEFERRED fires when COMMIT is attempted after the
 // wallet, profile, cosmetic, receipt, events and sequence writes. The
 // guard rejects a premature/incomplete checkpoint with a distinct marker.
 await owner.query(`
  CREATE FUNCTION snake_lab.fixture_migration_commit_fault() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, snake_lab, pg_temp AS $$
  BEGIN
   IF (SELECT count(*) FROM snake_lab.players) <> 2 OR
      (SELECT count(*) FROM snake_lab.account_profile) <> 2 OR
      (SELECT count(*) FROM snake_lab.owned_cosmetic) <> 1 OR
      (SELECT count(*) FROM snake_lab.match_receipts) <> 2 OR
      (SELECT count(*) FROM snake_lab.match_ledger) <> 3 OR
      (SELECT count(*) FROM snake_lab.account_event) <> 3 OR
      (SELECT last_value FROM snake_lab.account_ids) <> 3
   THEN RAISE EXCEPTION USING ERRCODE='PZ002', MESSAGE='fixture_migration_wrong_phase'; END IF;
   RAISE EXCEPTION USING ERRCODE='PZ001', MESSAGE='fixture_migration_commit_failure';
  END $$;
  CREATE CONSTRAINT TRIGGER fixture_migration_commit_fault
  AFTER INSERT ON snake_lab.match_ledger
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  EXECUTE FUNCTION snake_lab.fixture_migration_commit_fault();
 `);
 await assert.rejects(migrateSQLiteSnapshot(sourcePath,owner),
  {code:'PZ001',message:'fixture_migration_commit_failure'});
 const failed=await destinationState(owner);
 assertSamePrivateSnapshot(clean,failed);
 assertSamePrivateSnapshot(sourceBefore,await sourceByteSnapshot(sourceDir));
 await owner.query(`
  DROP TRIGGER fixture_migration_commit_fault ON snake_lab.match_ledger;
  DROP FUNCTION snake_lab.fixture_migration_commit_fault();
 `);
 const retry=await migrateSQLiteSnapshot(sourcePath,owner);
 assert.deepEqual(retry,{accounts:2,cosmetics:1,ledger:6,finals:2,pending:0,sessionsImported:0});
 assertSamePrivateSnapshot(sourceBefore,await sourceByteSnapshot(sourceDir));
 assert.equal(await scalar(owner,'SELECT sum(balance)::int FROM snake_lab.players'),170);
 assert.equal(await scalar(owner,'SELECT sum(coins)::int FROM snake_lab.match_ledger'),30);
 assert.equal(await scalar(owner,'SELECT count(*)::int FROM snake_lab.match_ledger'),3);
 assert.equal(await scalar(owner,'SELECT count(*)::int FROM snake_lab.match_history'),3);
 assert.equal(await scalar(owner,'SELECT count(*)::int FROM snake_lab.match_receipts WHERE settled_at IS NULL'),0);
 const migrated=await destinationState(owner);
 assert.deepEqual(migrated.sequence,{last_value:3,is_called:false});
 await assert.rejects(migrateSQLiteSnapshot(sourcePath,owner),/destination_must_be_empty/);
 assertSamePrivateSnapshot(migrated,await destinationState(owner));
 assertSamePrivateSnapshot(sourceBefore,await sourceByteSnapshot(sourceDir));

 const pool=new Pool({host:HOST,port:dbPort,user:'snake_runtime',password:runtimePassword,database:'postgres',ssl:false,
  max:3,statement_timeout:5000,connectionTimeoutMillis:4000});
 let pgFault=false;
 to=await start(makePostgresAccounts(pool,{onError:()=>{pgFault=true;}}));
 for(const [name,before] of [[actorA,sourceA],[actorB,sourceB]]){
  const fresh=await auth(to,'login',name);
  assert.equal((await to.request('me',{cookie:fresh.cookie})).status,200);
  assert.deepEqual((await to.request('me',{cookie:fresh.cookie})).body,before);
 }
 assert.equal(to.fault()||pgFault,false);
 t.diagnostic(JSON.stringify({scope:'owned loopback SQLite to native PostgreSQL commit interruption',
  nativeVersionNumber:native.version,deferredFaultAfterStaging:true,destinationTablesAndSequenceRolledBack:true,
  sourceMainDatabaseBytesUnchanged:true,retryCommittedOnce:true,duplicateRefusedAndPreservedDestination:true,
  accounts:retry.accounts,cosmetics:retry.cosmetics,settledReceipts:retry.finals,payoutRows:3,
  sessionImportCount:retry.sessionsImported,freshLoginProfileAndWalletParity:true,addedCoins:0}));
});
