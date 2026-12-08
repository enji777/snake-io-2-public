import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const HOST='127.0.0.1';
const OPT_IN=process.env.SNAKE_QA_PG_MIGRATION_HISTORY==='1';
const AT=1_700_000_000_000;
const ownSeat='migration-history-owner',guestSeat='migration-history-guest';
const route='/api/account/';
const shapes=['arena','cause','coins','players','rank','score','time'];
const scalar=async(c,sql)=>Object.values((await c.query(sql)).rows[0])[0];

async function bind(server){
 const listening=once(server,'listening');
 server.listen(0,HOST);
 await listening;
 return server.address().port;
}
const close=server=>new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
const stop=async app=>{if(app)await app.stop();};
const credentials=name=>({username:name,password:'owned synthetic migration history fixture 23'});
const projection=(time,score,arena)=>({time,score,arena,rank:1,players:2,coins:10,cause:'time'});

async function start(accounts){
 const {makeUnifiedServer}=await import('../../../server.mjs');
 const faults=[];
 const app=makeUnifiedServer({accounts,onError:()=>faults.push('app_fault')});
 let origin;
 try{origin='http://'+HOST+':'+await bind(app);}
 catch(error){await stop(app);throw error;}
 async function request(path,{cookie,data}={}){
  const res=await fetch(origin+route+path,{method:data?'POST':'GET',headers:{...(cookie?{cookie}:{}),
   ...(data?{'content-type':'application/json'}:{})},body:data?JSON.stringify(data):undefined,
   signal:AbortSignal.timeout(6000),redirect:'error'});
  return {status:res.status,body:await res.json(),headers:res.headers,cookie:res.headers.getSetCookie()?.[0]?.split(';')[0]};
 }
 async function startSession(verb,name){
  const got=await request(verb,{data:credentials(name)});
  assert.equal(got.status,verb==='login'?200:201);
  assert.ok(got.cookie);
  return {id:got.body.id,cookie:got.cookie};
 }
 return {app,request,startSession,faults};
}
async function pages(server,actor,arena=null){
 const result=[],cursors=new Set();
 let next=null;
 do{
  const path='history'+(arena?'?arena='+arena:'')+(next?(arena?'&':'?')+'before='+encodeURIComponent(next):'');
  const response=await server.request(path,{cookie:actor.cookie});
  assert.equal(response.status,200);
  assert.equal(response.headers.get('x-snake-account-id'),String(actor.id));
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.equal(response.cookie,undefined);
  assert.ok(response.body.matches.length<=20);
  assert.ok(response.body.matches.every(row=>Object.keys(row).sort().join(',')===shapes.join(',')));
  result.push(response.body.matches);
  next=response.body.nextCursor;
  if(next){
   assert.ok(result.length<4&&typeof next==='string'&&!cursors.has(next));
   cursors.add(next);
  }
 }while(next!==null);
 return {result,first:[...cursors][0]};
}
async function selectedHistory(server,actor,other,expected){
 const ice=await pages(server,actor,'ice'),night=await pages(server,actor,'night');
 for(const [arena,selected] of [['ice',ice],['night',night]]){
  assert.deepEqual(selected.result.map(group=>group.length),[20,1]);
  assert.deepEqual(selected.result.flat(),expected.filter(row=>row.arena===arena));
 }
 const first=ice.first;
 for(const [suffix,requester] of [['?arena=night&before='+first,actor],['?before='+first,actor],
     ['?arena=ice&before='+first,other],['?arena=ice&arena=night',actor]]){
  const res=await server.request('history'+suffix,{cookie:requester.cookie});
  assert.equal(res.status,400);assert.deepEqual(res.body,{error:'invalid_history_cursor'});
  assert.equal(res.headers.get('x-snake-account-id'),null);
 }
 const guest=await server.request('history?arena=ice');
 assert.equal(guest.status,401);assert.equal(guest.headers.get('x-snake-account-id'),null);
 return {ice:ice.result,night:night.result};
}
async function profile(server,actor){
 const response=await server.request('me',{cookie:actor.cookie});
 assert.equal(response.status,200);
 return response.body;
}
async function finish(account,builder,{id,time,score,arena},clock){
 clock.now=time;
 assert.deepEqual(builder.settleMatch({matchId:id,arena,cause:'time',
  ranking:[{id:ownSeat,nick:'Synthetic owner',score,rank:1},{id:guestSeat,nick:'Synthetic guest',score:0,rank:2}],
  // Current SQLite legacy source: fixed configured award and no reward
  // for the guest seat. Exercise the canonical application settlement.
  awards:[{userId:account.id,coins:10,seat:ownSeat}]
 }),{applied:true});
}
test('owned native migration preserves paginated SQLite history, ownership and wallet once',{skip:!OPT_IN,timeout:45000},async t=>{
 const [{default:EmbeddedPostgres},{Pool},{createAccounts},{makePostgresAccounts},{migrateSQLiteSnapshot}]=await Promise.all([
  import('embedded-postgres'),import('pg'),import('../../accounts.mjs'),import('../postgres-accounts.mjs'),import('../migrate-local.mjs')
 ]);
 const root=await mkdtemp(join(tmpdir(),'snake-pg-migration-page-owned-'));
 const snapshot=join(root,'source.sqlite');
 const clock={now:AT},sourceFaults=[];
 let from,to,owner,db,started=false;
 t.after(async()=>{
  let failed=false;
  for(const action of [()=>stop(from?.app),()=>stop(to?.app),()=>owner?.end(),()=>started?db.stop():null]){
   try{await action();}catch{failed=true;}
  }
  assert.equal(failed,false,'owned fixture shutdown');
  await rm(root,{force:true,recursive:true});
 });
 const sqlite=createAccounts({dbPath:snapshot,now:()=>clock.now,onError:()=>sourceFaults.push('source_fault')});
 from=await start(sqlite);
 const oldA=await from.startSession('register','Own_Migration_History');
 const oldB=await from.startSession('register','Other_Migration_History');
 for(const [actor,item,itemPrice] of [[oldA,'mint',60],[oldB,'sunset',100]]){
  const bought=await from.request('buy',{cookie:actor.cookie,data:{
   itemId:item,requestId:'migration-paged-buy-'+item,expectedAccount:actor.id,expectedPrice:itemPrice
  }});
  assert.equal(bought.status,200);assert.equal(bought.body.balance,100-itemPrice);
  const equipped=await from.request('equip',{cookie:actor.cookie,data:{itemId:item}});
  assert.equal(equipped.status,200);assert.equal(equipped.body.equipped,item);
 }
 const suffix='-_0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
 const own=Array.from({length:42},(_,i)=>({
  id:'history-snap-'+suffix[(i*5)%suffix.length],time:i===3?AT+1:i===9?AT-1:AT,
  score:100+i,arena:i%2?'night':'ice'
 }));
 const unrelated=[{id:'history-other-A',time:AT+3,score:900,arena:'night'},{id:'history-other-Z',time:AT-2,score:901,arena:'ice'}];
 for(const row of own)await finish(oldA,sqlite,row,clock);
 for(const row of unrelated)await finish(oldB,sqlite,row,clock);
 const sorted=own.toSorted((a,b)=>b.time-a.time||Number(a.id<b.id)-Number(a.id>b.id));
 const expected=sorted.map(({time,score,arena})=>projection(time,score,arena));
 const oldAHistory=await pages(from,oldA),oldBHistory=await pages(from,oldB);
 assert.deepEqual(oldAHistory.result,[expected.slice(0,20),expected.slice(20,40),expected.slice(40)]);
 assert.deepEqual(oldBHistory.result,[unrelated.map(({time,score,arena})=>projection(time,score,arena))]);
 const oldSelected=await selectedHistory(from,oldA,oldB,expected);
 const oldAProfile=await profile(from,oldA),oldBProfile=await profile(from,oldB);
 assert.deepEqual([oldAProfile.balance,oldBProfile.balance],[460,20]);
 assert.deepEqual([oldAProfile.equipped,oldBProfile.equipped],['mint','sunset']);
 assert.deepEqual([oldAProfile.inventory,oldBProfile.inventory],[['mint'],['sunset']]);
 assert.deepEqual(from.faults,[]);assert.deepEqual(sourceFaults,[]);
 // Closing the actual HTTP service also closes the only SQLite writer.
 await from.app.stop();from=null;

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
 assert.deepEqual(await migrateSQLiteSnapshot(snapshot,owner),{
  accounts:2,cosmetics:2,ledger:48,finals:44,pending:0,sessionsImported:0,
 });
 const pgFaults=[];
 const pool=new Pool({host:HOST,port:dbPort,user:'snake_runtime',password:runtimePassword,database:'postgres',ssl:false,
  max:3,statement_timeout:5000,connectionTimeoutMillis:4000});
 to=await start(makePostgresAccounts(pool,{onError:()=>pgFaults.push('pg_fault')}));
 for(const actor of [oldA,oldB]){
  const stale=await to.request('history',{cookie:actor.cookie});
  assert.equal(stale.status,401);
 }
 const a=await to.startSession('login','Own_Migration_History');
 const b=await to.startSession('login','Other_Migration_History');
 assert.deepEqual([a.id,b.id],[oldA.id,oldB.id]);
 const expired=await to.request('history?before='+encodeURIComponent(oldAHistory.first),{cookie:a.cookie});
 assert.equal(expired.status,400);assert.deepEqual(expired.body,{error:'invalid_history_cursor'});
 const aHistory=await pages(to,a),bHistory=await pages(to,b);
 assert.deepEqual(aHistory.result,oldAHistory.result);
 assert.deepEqual(bHistory.result,oldBHistory.result);
 const newSelected=await selectedHistory(to,a,b,expected);
 assert.deepEqual(newSelected,oldSelected);
 assert.equal(new Set(aHistory.result.flat().map(x=>x.score)).size,42);
 assert.equal(aHistory.result.flat().reduce((sum,x)=>sum+x.coins,0),420);
 assert.equal(bHistory.result.flat().reduce((sum,x)=>sum+x.coins,0),20);
 for(const [actor,before] of [[a,oldAProfile],[b,oldBProfile]])assert.deepEqual(await profile(to,actor),before);
 assert.equal(await scalar(owner,'SELECT count(*)::int FROM snake_lab.match_ledger'),44);
 assert.equal(await scalar(owner,'SELECT count(*)::int FROM snake_lab.match_receipts WHERE settled_at IS NULL'),0);
 assert.equal(await scalar(owner,'SELECT sum(balance)::int FROM snake_lab.players'),480);
 assert.equal(await scalar(owner,"SELECT count(*)::int FROM snake_lab.account_event WHERE event_key='starter'"),2);
 assert.deepEqual(to.faults,[]);assert.deepEqual(pgFaults,[]);
 t.diagnostic(JSON.stringify({scope:'owned loopback SQLite to native PostgreSQL profile and history',
  nativeVersionNumber:native.version,ownPageLengths:aHistory.result.map(page=>page.length),
  unrelatedPageLengths:bHistory.result.map(page=>page.length),
  tiedTimestamps:own.filter(row=>row.time===AT).length,ownHistoryCoins:420,unrelatedHistoryCoins:20,
  sameDtosAndOrder:true,sameHistoricalWallets:true,sameEquippedCosmetics:true,
  filteredIcePageLengths:newSelected.ice.map(page=>page.length),filteredNightPageLengths:newSelected.night.map(page=>page.length),
  iceTiedTimestamps:newSelected.ice.flat().filter(row=>row.time===AT).length,filteredCursorScopedToAccountAndArena:true,
  thenFreshLoginRequired:true,oldCursorRejectedOnMigration:true,addedCoins:0,duplicatedHistoryRows:0}));
});
