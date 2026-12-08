import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createConnection,createServer} from 'node:net';
import {createServer as createHttpServer} from 'node:http';
import {EventEmitter,once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join as pathJoin} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import EmbeddedPostgres from 'embedded-postgres';
import {Pool} from 'pg';
import {claimPostgresMatchAuthority} from './match-authority.mjs';
import {openDurablePostgresServer} from './durable-server.mjs';
import {makePostgresAccounts,openDurablePostgresAccounts} from './postgres-accounts.mjs';
import {assertFailedStartupProcess} from './startup-supervisor.fixture.mjs';

const serverFile=new URL('./durable-server.mjs',import.meta.url).href;
const pgModule=new URL('./node_modules/pg/lib/index.js',import.meta.url).href;
const childSource=[
 'import pg from '+JSON.stringify(pgModule)+';',
 'import {openDurablePostgresServer} from '+JSON.stringify(serverFile)+';',
 'const pool=new pg.Pool(JSON.parse(process.env.SNAKE_SYNTH_DB));',
 'const options=JSON.parse(process.argv[2]);',
 'try {const app=await openDurablePostgresServer(pool,{accountsOptions:options.probes,authorityShutdownGraceMs:options.grace,serverOptions:{roundOptions:JSON.parse(process.argv[1])},',
 'onAuthorityLost:err=>{const message="AUTHORITY_LOST "+err.reason+"\\n";if(options.hardExit){process.stdout.write(message,()=>process.exit(2));}else{process.stdout.write(message);process.exitCode=2;}}});',
 'if(options.drainControl)process.on("message",async ({op,id,timeoutMs})=>{',
 'try{if(op==="drain"){const finishing=app.beginDrain({timeoutMs});process.send({id,phase:"fenced"});process.send({id,phase:"result",result:await finishing});}',
 'else if(op==="stop"){await app.stop();process.send({id,phase:"stopped"},()=>process.disconnect());}}',
 'catch(error){process.send({id,phase:"error",reason:error.message});}});',
 'app.listen(0,"127.0.0.1",()=>console.log("PORT "+app.address().port));}',
 'catch(error){console.error(error.message);await pool.end();process.exitCode=2;}'
].join('\n');

async function lab(t,{beforeMigration}={}){
 const local=await mkdtemp(pathJoin(tmpdir(),'snake-pg-lifecycle-'));
 const portProbe=createServer().listen(0,'127.0.0.1');
 await once(portProbe,'listening');
 const port=portProbe.address().port;await new Promise(r=>portProbe.close(r));
 const password=randomBytes(20).toString('hex');
 const embedded=new EmbeddedPostgres({
  databaseDir:pathJoin(local,'db'),user:'snakeqa',password:randomBytes(20).toString('hex'),port,persistent:true,
  authMethod:'scram-sha-256',initdbFlags:['--locale=C','--encoding=UTF8'],
  postgresFlags:['-c','listen_addresses=127.0.0.1','-c','unix_socket_directories=','-c','fsync=on','-c','synchronous_commit=on'],
  onLog:()=>{}
 });
 let started=false,owner;const children=new Set(),pools=new Set(),inspectors=new Set();
 t.after(async()=>{
  for(const p of children){if(p.exitCode===null&&p.signalCode===null){const exited=once(p,'exit');p.kill('SIGKILL');await exited;}}
  for(const p of pools)await p.end();
  for(const client of inspectors)await client.end();
  if(owner)await owner.end();
  if(started)await embedded.stop();
  await rm(local,{recursive:true,force:true});
 });
 await embedded.initialise();await embedded.start();started=true;
 owner=embedded.getPgClient('postgres','127.0.0.1');await owner.connect();
 await owner.query("SET statement_timeout='5s'");
 for(const file of ['schema.sql','account-schema.sql'])
  await owner.query(await readFile(new URL(file,import.meta.url),'utf8'));
 await owner.query("CREATE ROLE snake_runtime NOINHERIT LOGIN PASSWORD '"+password+"'");
 await owner.query(await readFile(new URL('runtime-grants.sql',import.meta.url),'utf8'));
 if(beforeMigration)await beforeMigration(owner);
 await owner.query(await readFile(new URL('lifecycle-v1.sql',import.meta.url),'utf8'));
 const config={host:'127.0.0.1',user:'snake_runtime',password,port,database:'postgres',max:5,
  statement_timeout:5000,connectionTimeoutMillis:4000};
 function pool(transport,{fixtureCloses=false}={}){
  const p=new Pool({...config,...transport});if(!fixtureCloses)pools.add(p);return p;
 }
 async function start(round={seconds:.4,countdown:.15},{reject,transport,probes,grace,hardExit,drainControl=false}={}){
  const child=spawn(process.execPath,['--input-type=module','-e',childSource,JSON.stringify(round),JSON.stringify({probes,grace,hardExit,drainControl})],
   {env:{...process.env,SNAKE_SYNTH_DB:JSON.stringify({...config,...transport})},
    ...(drainControl?{stdio:['ignore','pipe','pipe','ipc']}:{})});
  children.add(child);child.once('exit',()=>children.delete(child));
  let stdout='',stderr='';child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
  child.stdout.on('data',d=>{stdout+=d});child.stderr.on('data',d=>{stderr+=d});
  for(let i=0;i<130&&!/PORT \d+/.test(stdout)&&child.exitCode===null;i++)await delay(35);
  if(reject){assert.equal(child.exitCode,2);assert.match(stderr,reject);return;}
  const port=/PORT (\d+)/.exec(stdout);assert.ok(port,stderr||'game did not open port');
  const base='http://127.0.0.1:'+port[1];
  const http=(url,{data,token,cookie,method=data===undefined?'GET':'POST'}={})=>
   fetch(base+url,{method,signal:AbortSignal.timeout(6000),
    headers:{...(data?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{}),...(cookie?{cookie}:{})},
    body:data?JSON.stringify(data):undefined});
  const register=async username=>{
   const r=await http('/api/account/register',{data:{username,password:'synthetic-passphrase-147'}});
   assert.equal(r.status,201);return {...await r.json(),cookie:r.headers.get('set-cookie').split(';',1)[0]};
  };
  const enter=async (data,cookie)=>{
   const r=await http('/room',{data,cookie});assert.equal(r.status,201);return r.json();
  };
  const op=(p,name,extra={})=>http('/room/'+p.room+'/'+name,{token:p.token,method:'POST',...extra});
  const watch=async p=>{
   const response=await op(p,'stream',{method:'GET'});assert.equal(response.status,200);
   const reader=response.body.getReader(),decoder=new TextDecoder();let q='';
   return {close:()=>reader.cancel().catch(()=>{}),phase:async want=>{
    for(;;){
     const n=q.indexOf('\n\n');
     if(n<0){const {value,done}=await reader.read();assert.equal(done,false);q+=decoder.decode(value,{stream:true});continue;}
     const e=q.slice(0,n);q=q.slice(n+2);
     if(e.startsWith('event: heartbeat'))await (await op(p,'heartbeat',{data:JSON.parse(e.split('\ndata: ')[1])})).arrayBuffer();
     if(!e.startsWith('event: snapshot'))continue;
     const packet=JSON.parse(e.split('\ndata: ')[1]);
     if(packet.round?.phase===want)return packet;
    }
   }};
  };
  const history=async cookie=>{
   const r=await http('/api/account/matches',{cookie});assert.equal(r.status,200);return (await r.json()).matches;
  };
  const profile=async cookie=>(await http('/api/account/me',{cookie})).json();
  const kill=async()=>{const terminated=once(child,'exit');child.kill('SIGKILL');assert.deepEqual(await terminated,[null,'SIGKILL']);};
  const stopped=async(reason)=>{
   if(child.exitCode===null&&child.signalCode===null){
    try{await once(child,'exit',{signal:AbortSignal.timeout(5500)});}
    catch(error){throw new Error('old game did not stop',{cause:error});}
   }
   assert.equal(child.exitCode,2);assert.match(stdout,/AUTHORITY_LOST/);
   if(reason)assert.ok(stdout.includes('AUTHORITY_LOST '+reason),stdout);
  };
  // Test-only IPC: drive the private host API without an HTTP admin route.
  const callControl=(op,phases,timeoutMs)=>{
   assert.equal(drainControl,true);
   const id=randomUUID(),signal=AbortSignal.timeout(7000);
   const awaited=Object.fromEntries(phases.map(phase=>[phase,new Promise((resolve,reject)=>{
    const remove=()=>{child.off('message',onMessage);signal.removeEventListener('abort',onAbort);};
    const onMessage=message=>{
     if(message?.id!==id)return;
     if(message.phase==='error'){remove();reject(Error(message.reason));}
     else if(message.phase===phase){remove();resolve(message.result);}
    };
    const onAbort=()=>{remove();reject(signal.reason);};
    child.on('message',onMessage);signal.addEventListener('abort',onAbort,{once:true});
   })]));
   for(const promise of Object.values(awaited))void promise.catch(()=>{});
   child.send({op,id,timeoutMs});
   return awaited;
  };
  const drain=async(timeoutMs)=>{
   const {fenced,result}=callControl('drain',['fenced','result'],timeoutMs);
   await fenced;return {result};
  };
  const stopCleanly=async()=>{
   const closed=once(child,'close',{signal:AbortSignal.timeout(7000)});
   void closed.catch(()=>{});
   await callControl('stop',['stopped']).stopped;
   assert.deepEqual(await closed,[0,null]);
  };
  return {http,register,enter,op,watch,history,profile,kill,stopped,drain,stopCleanly};
 }
 const superviseFailedStartup=(transport,options)=>assertFailedStartupProcess({...config,...transport},options);
 const inspect=async()=>{
  const client=embedded.getPgClient('postgres','127.0.0.1');inspectors.add(client);
  await client.connect();await client.query("SET statement_timeout='5s'");return client;
 };
 return {owner,pool,start,port,inspect,superviseFailedStartup};
}

// Transparent on loopback until partition. During partition consume and
// hold bytes, but emit neither FIN nor RST to either peer. Brief delay can
// resume on the same socket; dropping upstream sessions is explicit.
async function blackholeProxy(target){
 let muted=false;
 const peers=new Set(),pending=[],withheldClients=new Set(),byUpstreamPort=new Map(),traffic=new Map();
 const event=new EventEmitter();
 const forward=(from,to,data)=>{
  if(!to.destroyed&&!to.write(data)){
   from.pause();to.once('drain',()=>from.resume());
  }
 };
 const proxy=createServer(client=>{
  const backend=createConnection({host:'127.0.0.1',port:target});
  const pair={client,backend,port:null};peers.add(pair);
  backend.once('connect',()=>{
   pair.port=backend.localPort;
   byUpstreamPort.set(pair.port,pair);
  });
  for(const [from,to] of [[client,backend],[backend,client]]){
   from.on('data',data=>{
    if(muted){
     pending.push([from,to,data]);
     if(from===client)withheldClients.add(from);
     if(pair.port!==null){
      const observed=traffic.get(pair.port)??{toDb:0,toApp:0};
      observed[from===client?'toDb':'toApp']+=data.length;
      traffic.set(pair.port,observed);event.emit('withheld');
     }
     return;
    }
    forward(from,to,data);
   });
   from.on('close',()=>{
    if(!muted){
     to.destroy();peers.delete(pair);
     if(byUpstreamPort.get(pair.port)===pair)byUpstreamPort.delete(pair.port);
    }
   });
   from.on('error',()=>{if(!muted)to.destroy();});
  }
 });
 proxy.listen(0,'127.0.0.1');await once(proxy,'listening');
 return {
  port:proxy.address().port,
  mute(){muted=true;withheldClients.clear();traffic.clear();},
  resume(){muted=false;for(const packet of pending.splice(0))forward(...packet);},
  withheldClients:()=>withheldClients.size,
  hasUpstreamPort:port=>byUpstreamPort.has(port),
  async waitHeld(port,direction,timeoutMs){
   if(!['toDb','toApp'].includes(direction))throw Error('invalid_fixture_traffic_direction');
   assert.ok(byUpstreamPort.has(port),'known database-side ephemeral TCP port');
   const signal=AbortSignal.timeout(timeoutMs);
   try{
    for(;;){
     const bytes=traffic.get(port)?.[direction]??0;
     if(bytes>0)return {port,direction,bytes};
     await once(event,'withheld',{signal});
    }
   }catch(error){throw new Error('no withheld '+direction+' on mapped TCP pair',{cause:error});}
  },
  async close(){
   for(const {client,backend} of peers){client.destroy();backend.destroy();}
   peers.clear();pending.length=0;withheldClients.clear();byUpstreamPort.clear();traffic.clear();
   if(proxy.listening)await new Promise(r=>proxy.close(r));
  }
 };
}

test('native PostgreSQL: failed paid start stays waiting, contender is fenced, pre-final SIGKILL becomes its own abort',{timeout:26000},async t=>{
 const db=await lab(t),first=await db.start({seconds:20,countdown:10});
 const player=await first.register('PgStart_Player'),other=await first.register('PgStart_Other');
 const p=await first.enter({mode:'timed'},player.cookie),stream=await first.watch(p);t.after(()=>stream.close());
 const initial=await stream.phase('waiting');
 await db.owner.query("CREATE FUNCTION snake_lab._deny_start() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture_unavailable'; END $$; CREATE TRIGGER deny_start BEFORE INSERT ON snake_lab.match_lifecycle_v1 FOR EACH ROW EXECUTE FUNCTION snake_lab._deny_start()");
 const failed=await first.op(p,'start-round');assert.equal(failed.status,503);
 assert.equal((await failed.json()).error,'start_storage_unavailable');
 assert.deepEqual((await stream.phase('waiting')).players,initial.players);
 await db.owner.query('DROP TRIGGER deny_start ON snake_lab.match_lifecycle_v1');
 assert.equal((await first.op(p,'start-round')).status,200);await stream.phase('countdown');
 const before=(await db.owner.query('SELECT * FROM snake_lab.match_lifecycle_v1')).rows[0];assert.equal(before.state,'started');
 assert.deepEqual(JSON.parse(before.start_payload).roster,[{seat:p.id,account:player.id}]);
 await db.start(undefined,{reject:/match_authority_in_use/});
 assert.equal((await db.owner.query('SELECT state FROM snake_lab.match_lifecycle_v1')).rows[0].state,'started');
 await first.kill();
 const next=await db.start();
 const history=await next.history(player.cookie);
 assert.equal(history[0].id,before.match_id);assert.equal(history[0].state,'aborted');assert.equal(history[0].reason,'server_restart');
 assert.deepEqual(history[0].payout,{state:'none'});
 assert.deepEqual(await next.history(other.cookie),[]);
 assert.equal((await next.http('/api/account/matches')).status,401);
 const profile=await next.profile(player.cookie);assert.equal(profile.balance,100);
 assert.deepEqual(profile.pendingMatches,[{arena:history[0].arena,startedAt:history[0].startedAt,state:'aborted',reason:'server_restart'}]);
 assert.equal((await db.owner.query('SELECT count(*)::int AS n FROM snake_lab.match_receipts')).rows[0].n,0);
});

test('native PostgreSQL real app SIGKILL after receipt and after wallet recovers identical result once',{timeout:26000},async t=>{
 const db=await lab(t),first=await db.start();
 const player=await first.register('PgFinal_Player'),p=await first.enter({mode:'timed',arena:'ice'},player.cookie);
 const stream=await first.watch(p);t.after(()=>stream.close());
 await db.owner.query("CREATE FUNCTION snake_lab._deny_credit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture_wallet' USING ERRCODE='23514'; END $$; CREATE TRIGGER deny_credit BEFORE INSERT ON snake_lab.match_ledger FOR EACH ROW EXECUTE FUNCTION snake_lab._deny_credit()");
 assert.equal((await first.op(p,'start-round')).status,200);
 const result=await stream.phase('finished');
 const recorded=(await db.owner.query('SELECT m.match_id,m.state,m.finish_payload,r.payload,r.settled_at FROM snake_lab.match_lifecycle_v1 m JOIN snake_lab.match_receipts r USING(match_id)')).rows[0];
 assert.equal(recorded.state,'final');assert.equal(recorded.payload,recorded.finish_payload);assert.equal(recorded.settled_at,null);
 assert.equal(JSON.parse(recorded.payload).ranking[0].score,result.round.ranking[0].score);
 const waiting=await first.history(player.cookie);
 assert.deepEqual(waiting[0].payout,{state:'queued'});
 let attempts=0;
 for(let i=0;i<80;i++){
  ({attempts}=(await db.owner.query('SELECT attempts FROM snake_lab.match_receipts WHERE match_id=$1',[recorded.match_id])).rows[0]);
  if(attempts>=1)break;
  await delay(25);
 }
 assert.ok(attempts>=1);
 assert.deepEqual((await first.profile(player.cookie)).pendingMatches,[{arena:'ice',startedAt:waiting[0].startedAt,state:'final',score:waiting[0].score,rank:waiting[0].rank,players:waiting[0].players,payoutDelayed:true}]);
 await first.kill();await db.owner.query('DROP TRIGGER deny_credit ON snake_lab.match_ledger');
 const second=await db.start();
 let got;
 for(let i=0;i<90;i++){[got]=await second.history(player.cookie);if(got.payout.state==='applied')break;await delay(50);}
 assert.equal(got.state,'final');assert.equal(got.id,recorded.match_id);
 assert.equal(got.score,result.round.ranking[0].score);assert.deepEqual(got.payout,{state:'applied',coins:10});
 const paid=await second.profile(player.cookie);assert.equal(paid.balance,110);
 assert.deepEqual(paid.pendingMatches,[]);assert.equal(paid.recentMatches[0].coins,10);
 await second.kill();
 const third=await db.start();
 assert.deepEqual((await third.history(player.cookie))[0],got);
 assert.equal((await third.profile(player.cookie)).balance,110);
 const payment=(await db.owner.query('SELECT (SELECT count(*)::int FROM snake_lab.match_ledger) n,payload FROM snake_lab.match_receipts')).rows[0];
 assert.deepEqual(payment,{n:1,payload:recorded.payload});
});

test('native SQL rejects legacy bypass, revoked backend and stale epoch after authority failover',{timeout:22000},async t=>{
 const db=await lab(t),pool=db.pool();
 await db.owner.query('INSERT INTO snake_lab.players VALUES(7,100)');
 const authority=await claimPostgresMatchAuthority(pool);t.after(()=>authority.close());
 let other=null;
 try{
  const owner=(await db.owner.query('SELECT epoch,backend_pid FROM snake_lab.simulation_authority_v1')).rows[0];
  const id='pg-fenced-fixture';
  const descriptor={matchId:id,room:'ABCDEF',round:1,arena:'night',seed:123,rulesVersion:'online-rules-v1',roster:[{seat:'eligible-seat',account:7}]};
  const match={matchId:id,arena:'night',cause:'time',rewardPolicy:'daily-cap-v1',finishedAt:1704200000000,
   ranking:[{id:'eligible-seat',nick:'Pilot',rank:1,score:3}],awards:[{userId:7,coins:10,seat:'eligible-seat'}]};
  await assert.rejects(claimPostgresMatchAuthority({options:{max:1}}),/match_authority_requires_pool_capacity/);
  const manualAbort={...descriptor,matchId:'pg-explicit-abort'};
  await authority.start(manualAbort);
  assert.equal(await authority.abort(manualAbort.matchId),true);
  await assert.rejects(authority.finalize({...match,matchId:manualAbort.matchId}),/match_not_owned/);
  await authority.start(descriptor);
  const payload=JSON.stringify({...match,matchId:undefined});
  await assert.rejects(pool.query('SELECT snake_lab.record_match($1,$2)',[id,payload]),/durable_match_requires_authority/);
  await assert.rejects(pool.query('SELECT snake_lab._record_receipt_v1($1,$2)',[id,payload]),/permission denied/);
  await assert.rejects(pool.query('SELECT snake_lab.abort_timed_start_v1($1,$2)',[owner.epoch,id]),/authority_lost/);
  await assert.rejects(authority.finalize({...match,awards:[{userId:7,coins:8,seat:'eligible-seat'}]}),/final_roster_conflict/);
  assert.equal((await db.owner.query('SELECT state FROM snake_lab.match_lifecycle_v1 WHERE match_id=$1',[id])).rows[0].state,'started');
  assert.equal((await db.owner.query('SELECT pg_terminate_backend($1) AS ok',[owner.backend_pid])).rows[0].ok,true);
  await assert.rejects(authority.finalize(match));
  await assert.rejects(authority.start({...descriptor,matchId:'pg-expired-backend'}),/authority_lost/);
  other=await pool.connect();const epoch=randomUUID();
  assert.equal((await other.query('SELECT snake_lab.claim_match_authority_v1($1) AS changed',[epoch])).rows[0].changed,1);
  await assert.rejects(other.query('SELECT snake_lab.finalize_timed_match_v1($1,$2,$3)',[owner.epoch,id,payload]),/authority_lost/);
  await assert.rejects(other.query('SELECT snake_lab.finalize_timed_match_v1($1,$2,$3)',[epoch,id,payload]),/match_not_owned/);
  assert.equal((await db.owner.query('SELECT state FROM snake_lab.match_lifecycle_v1 WHERE match_id=$1',[id])).rows[0].state,'aborted');
  assert.equal((await db.owner.query('SELECT count(*)::int AS n FROM snake_lab.match_receipts')).rows[0].n,0);
 }finally{other?.release(true);authority.close();}
});

test('migration preserves an existing legacy receipt and opt-in payouts still honor the daily cap',{timeout:20000},async t=>{
 const played=1704200000000;
 const legacy=(id,coins)=>JSON.stringify({arena:'night',cause:'time',rewardPolicy:'daily-cap-v1',finishedAt:played,
  ranking:[{id:'ranked-seat',nick:'Pilot',rank:1,score:3}],awards:[{userId:8,coins,seat:'ranked-seat'}]});
 const db=await lab(t,{beforeMigration:async owner=>{
  await owner.query('INSERT INTO snake_lab.players VALUES(8,100)');
  for(let n=0;n<5;n++){
   const id='legacy-cap-'+n;
   await owner.query('SELECT snake_lab.record_match($1,$2)',[id,legacy(id,n===4?8:10)]);
   await owner.query('SELECT snake_lab.settle_match($1)',[id]);
  }
 }});
 const pool=db.pool(),authority=await claimPostgresMatchAuthority(pool);
 try{
  const fresh='pg-cap-partial',over='pg-cap-overday';
  for(const [round,id] of [[1,fresh],[2,over]]){
   await authority.start({matchId:id,room:'ABCDEF',round,arena:'night',seed:100,rulesVersion:'online-rules-v1',
    roster:[{seat:'ranked-seat',account:8}]});
   const {ranking,awards,...rest}=JSON.parse(legacy(id,10));
   const final={matchId:id,...rest,ranking,awards};
   assert.equal(await authority.finalize(final),true);
   assert.equal(await authority.finalize(final),false);
   assert.equal(await authority.abort(id),false);
   assert.equal((await pool.query('SELECT snake_lab.settle_next() AS id')).rows[0].id,id);
  }
  assert.equal((await db.owner.query("SELECT payload FROM snake_lab.match_receipts WHERE match_id='legacy-cap-0'")).rows[0].payload,legacy('legacy-cap-0',10));
  assert.equal((await db.owner.query('SELECT balance FROM snake_lab.players WHERE id=8')).rows[0].balance,150);
  const recent=(await pool.query('SELECT snake_lab.recent_timed_matches_v1(8) AS item')).rows.map(r=>r.item);
  const payouts=Object.fromEntries(recent.map(x=>[x.id,x.payout]));
  assert.deepEqual(payouts,{[fresh]:{state:'applied',coins:2},[over]:{state:'applied',coins:0}});
  assert.equal((await pool.query('SELECT snake_lab.recent_timed_matches_v1(9) AS item')).rowCount,0);
  const oldAbort='older-unresolved-abort';
  const descriptor={matchId:oldAbort,room:'ABCDEF',round:3,arena:'night',seed:100,rulesVersion:'online-rules-v1',
   roster:[{seat:'ranked-seat',account:8}]};
  await authority.start(descriptor);assert.equal(await authority.abort(oldAbort),true);
  for(let round=4;round<=24;round++){
   const id='completed-after-'+round;
   await authority.start({...descriptor,matchId:id,round});
   await authority.finalize({matchId:id,...JSON.parse(legacy(id,10))});
   await pool.query('SELECT snake_lab.settle_next()');
  }
  const lastTwenty=(await pool.query('SELECT snake_lab.recent_timed_matches_v1(8) AS item')).rows;
  assert.equal(lastTwenty.length,20);
  assert.ok(lastTwenty.every(({item})=>item.payout.state==='applied'&&item.payout.coins===0));
  const alerts=(await pool.query('SELECT snake_lab.recent_timed_matches_v1(8,true) AS item')).rows.map(({item})=>item.id);
  assert.deepEqual(alerts,[oldAbort]);
 }finally{authority.close();}
});

test('live native PG backend termination closes the stale HTTP game and a fresh process can recover',{timeout:24000},async t=>{
 const db=await lab(t),old=await db.start({seconds:20,countdown:10});
 const player=await old.register('LostAuthority_Player');
 const p=await old.enter({mode:'timed'},player.cookie),watch=await old.watch(p);t.after(()=>watch.close());
 assert.equal((await old.op(p,'start-round')).status,200);await watch.phase('countdown');
 const former=(await db.owner.query('SELECT epoch,backend_pid FROM snake_lab.simulation_authority_v1')).rows[0];
 assert.equal((await db.owner.query('SELECT pg_terminate_backend($1) AS ok',[former.backend_pid])).rows[0].ok,true);
 await old.stopped();
 await assert.rejects(old.http('/health'));
 const replacement=await db.start();
 const current=(await db.owner.query('SELECT epoch FROM snake_lab.simulation_authority_v1')).rows[0];
 assert.notEqual(current.epoch,former.epoch);
 const [aborted]=await replacement.history(player.cookie);
 assert.equal(aborted.state,'aborted');assert.equal(aborted.reason,'server_restart');
 assert.deepEqual(aborted.payout,{state:'none'});
 assert.equal((await replacement.profile(player.cookie)).balance,100);
});

test('actual logout while a paid admission waits for PostgreSQL aborts prepared start before countdown',{timeout:24000},async t=>{
 const db=await lab(t),app=await db.start({seconds:20,countdown:10});
 const player=await app.register('RevokedStart_Player'),p=await app.enter({mode:'timed'},player.cookie);
 const stream=await app.watch(p);t.after(()=>stream.close());
 const initial=await stream.phase('waiting');
 await db.owner.query("CREATE FUNCTION snake_lab._hold_start() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock(12800322); RETURN NEW; END $$; CREATE TRIGGER hold_start BEFORE INSERT ON snake_lab.match_lifecycle_v1 FOR EACH ROW EXECUTE FUNCTION snake_lab._hold_start()");
 await db.owner.query('SELECT pg_advisory_lock(12800322)');
 let response;
 try{
  response=app.op(p,'start-round');
  let blocked=false;
  for(let i=0;i<80;i++){
   const waited=await db.owner.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE 'SELECT snake_lab.begin_timed_match_v1%') AS yes");
   if(waited.rows[0].yes){blocked=true;break;}
   await delay(30);
  }
  assert.equal(blocked,true,'paid admission was waiting on its native INSERT');
  const loggedOut=await app.http('/api/account/logout',{cookie:player.cookie,data:{}});
  assert.equal(loggedOut.status,200);
 }finally{await db.owner.query('SELECT pg_advisory_unlock(12800322)');}
 const finished=await response;
 assert.equal(finished.status,409);
 assert.equal((await finished.json()).error,'roster_changed');
 const parked=await stream.phase('waiting');
 assert.deepEqual(parked.players,initial.players);
 assert.equal(parked.round.number,0);
 const state=(await db.owner.query('SELECT state,abort_reason FROM snake_lab.match_lifecycle_v1')).rows[0];
 assert.deepEqual(state,{state:'aborted',abort_reason:'roster_changed'});
 assert.equal((await db.owner.query('SELECT balance FROM snake_lab.players WHERE id=$1',[player.id])).rows[0].balance,100);
 assert.equal((await db.owner.query('SELECT count(*)::int AS n FROM snake_lab.match_receipts')).rows[0].n,0);
 // A normal retry by the same live controller is now a guest-only round.
 assert.equal((await app.op(p,'start-round')).status,200);
 await stream.phase('countdown');
 assert.equal((await db.owner.query('SELECT count(*)::int AS n FROM snake_lab.match_lifecycle_v1')).rows[0].n,1);
});

test('actual logout after visible countdown keeps frozen ranked seat and exactly one reward',{timeout:24000},async t=>{
 const db=await lab(t),app=await db.start({seconds:.5,countdown:1.2});
 const player=await app.register('FrozenSeat_Player'),p=await app.enter({mode:'timed'},player.cookie);
 const stream=await app.watch(p);t.after(()=>stream.close());
 assert.equal((await app.op(p,'start-round')).status,200);
 await stream.phase('countdown');
 assert.equal((await app.http('/api/account/logout',{cookie:player.cookie,data:{}})).status,200);
 assert.equal((await app.http('/api/account/matches',{cookie:player.cookie})).status,401);
 const played=await stream.phase('finished');
 const row=(await db.owner.query('SELECT state,start_payload,finish_payload FROM snake_lab.match_lifecycle_v1')).rows[0];
 assert.equal(row.state,'final');
 assert.deepEqual(JSON.parse(row.start_payload).roster,[{seat:p.id,account:player.id}]);
 const final=JSON.parse(row.finish_payload);
 assert.deepEqual(final.awards,[{userId:player.id,coins:10,seat:p.id}]);
 assert.equal(final.ranking[0].score,played.round.ranking[0].score);
 let balance;
 for(let i=0;i<80;i++){
  balance=(await db.owner.query('SELECT balance FROM snake_lab.players WHERE id=$1',[player.id])).rows[0].balance;
  if(balance===110)break;
  await delay(50);
 }
 assert.equal(balance,110);
 assert.equal((await db.owner.query('SELECT count(*)::int AS n FROM snake_lab.match_ledger')).rows[0].n,1);
});


test('a silent loopback TCP partition fences the old game before the remote owner actually disconnects',{timeout:26000},async t=>{
 const db=await lab(t),wire=await blackholeProxy(db.port);
 try{
  const inspector=await db.inspect();
  const probes={authorityProbeIntervalMs:100,authorityProbeTimeoutMs:500};
  const old=await db.start({seconds:20,countdown:10},{transport:{port:wire.port},probes,grace:300,hardExit:true});
  const player=await old.register('Partition_Player'),p=await old.enter({mode:'timed'},player.cookie);
  const stream=await old.watch(p);t.after(()=>stream.close());
  const holder=async()=> (await db.owner.query(
   'SELECT a.epoch,a.backend_pid,s.client_port FROM snake_lab.simulation_authority_v1 a JOIN pg_stat_activity s ON s.pid=a.backend_pid'
  )).rows[0];
  const former=await holder();
  assert.ok(wire.hasUpstreamPort(former.client_port),'dedicated authority uses mapped proxy pair');
  // Observe the real probe before resuming the short synchronized pause.
  // Do not assume some caller will happen to send within a fixed sleep.
  wire.mute();
  try{await wire.waitHeld(former.client_port,'toDb',1800);}
  finally{wire.resume();}
  assert.equal((await old.http('/health')).status,200);
  assert.deepEqual(await holder(),former);
  assert.equal((await old.op(p,'start-round')).status,200);await stream.phase('countdown');

  // Arm the exact authenticated lookup while transport is still healthy.
  // /me first reads login_session. Prove the query is held by our own lock
  // on the *other* dedicated TCP pair, not a timer/outbox write from either.
  await db.owner.query('BEGIN');
  let locked=true,me,stoppedAt,ownerPacket,accountPacket,started;
  try{
   await db.owner.query('LOCK TABLE snake_lab.login_session IN ACCESS EXCLUSIVE MODE');
   let meDone=false;
   me=old.http('/api/account/me',{cookie:player.cookie}).finally(()=>{meDone=true;});
   void me.catch(()=>{});
   let account;
   for(let i=0;i<120;i++){
    const result=await inspector.query(
     "SELECT pid,client_port FROM pg_stat_activity WHERE usename='snake_runtime' AND pid<>$1 AND wait_event_type='Lock' AND $2=ANY(pg_blocking_pids(pid)) AND query LIKE 'SELECT a.id::float8 AS id,a.name FROM snake_lab.login_session s%' AND query LIKE '%WHERE s.digest=$1 AND s.expires_at>$2%'",
     [former.backend_pid,db.owner.processID]);
    if(result.rowCount===1){account=result.rows[0];break;}
    await delay(25);
   }
   assert.ok(account,'real /me lookup reached the test-owned native lock');
   assert.equal(meDone,false);
   assert.notEqual(account.pid,former.backend_pid);
   assert.notEqual(account.client_port,former.client_port);
   assert.ok(wire.hasUpstreamPort(account.client_port),'separate account lookup uses mapped proxy pair');

   // The next owner probe must remain silent, and the staged account
   // response must be dropped on its own mapped connection after unlock.
   started=performance.now();wire.mute();
   ownerPacket=wire.waitHeld(former.client_port,'toDb',2000);
   accountPacket=wire.waitHeld(account.client_port,'toApp',2000);
   stoppedAt=old.stopped('probe_timeout').then(()=>performance.now());
   for(const witness of [ownerPacket,accountPacket,stoppedAt])void witness.catch(()=>{});
   await db.owner.query('ROLLBACK');locked=false;
  }finally{if(locked)await db.owner.query('ROLLBACK');}
  const [outbound,inbound,terminated]=await Promise.all([ownerPacket,accountPacket,stoppedAt]);
  assert.notEqual(outbound.port,inbound.port);
  assert.equal(outbound.direction,'toDb');assert.equal(inbound.direction,'toApp');
  assert.ok(outbound.bytes>0&&inbound.bytes>0,'both native legs withheld on their mapped sockets');
  const elapsed=terminated-started;
  assert.ok(elapsed>=400&&elapsed<2200,'bounded supervisor notification: '+elapsed+' ms');
  t.diagnostic(JSON.stringify({mappedPairs:2,authorityRequestBytes:outbound.bytes,accountResponseBytes:inbound.bytes,supervisorMs:Math.round(elapsed)}));
  await assert.rejects(old.http('/health'));
  await assert.rejects(me);
  // Local shutdown is not permission for split brain: the remote session
  // remains alive beyond the partition and still excludes a new claimant.
  assert.equal((await db.owner.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE pid=$1) AS live',[former.backend_pid])).rows[0].live,true);
  await db.start(undefined,{reject:/match_authority_in_use/});
  assert.equal((await db.owner.query('SELECT state FROM snake_lab.match_lifecycle_v1')).rows[0].state,'started');
  await wire.close();
  for(let i=0;i<80;i++){
   const result=await db.owner.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE pid=$1) AS live',[former.backend_pid]);
   if(!result.rows[0].live)break;
   await delay(30);
  }
  const replacement=await db.start();
  const current=(await db.owner.query('SELECT epoch FROM snake_lab.simulation_authority_v1')).rows[0];
  assert.notEqual(current.epoch,former.epoch);
  const [aborted]=await replacement.history(player.cookie);
  assert.equal(aborted.state,'aborted');assert.equal(aborted.reason,'server_restart');
  assert.deepEqual(aborted.payout,{state:'none'});
  assert.equal((await replacement.profile(player.cookie)).balance,100);
  assert.equal((await db.owner.query('SELECT count(*)::int AS n FROM snake_lab.match_receipts')).rows[0].n,0);
 }finally{await wire.close();}
});

test('loss of one ordinary idle PG checkout does not stop the dedicated authority',{timeout:24000},async t=>{
 const db=await lab(t),app=await db.start();
 const player=await app.register('HealthyAuthority_Player');
 assert.equal((await app.profile(player.cookie)).balance,100);
 const {backend_pid:authorityPid,epoch}= (await db.owner.query(
  'SELECT backend_pid,epoch FROM snake_lab.simulation_authority_v1')).rows[0];
 const {pid}= (await db.owner.query(
  "SELECT pid FROM pg_stat_activity WHERE usename='snake_runtime' AND pid<>$1 AND state='idle' ORDER BY pid LIMIT 1",[authorityPid])).rows[0];
 assert.equal((await db.owner.query('SELECT pg_terminate_backend($1) AS ok',[pid])).rows[0].ok,true);
 await delay(400);
 assert.equal((await app.http('/health')).status,200);
 assert.equal((await app.profile(player.cookie)).balance,100);
 const p=await app.enter({mode:'timed'},player.cookie),watch=await app.watch(p);t.after(()=>watch.close());
 assert.equal((await app.op(p,'start-round')).status,200);await watch.phase('finished');
 assert.deepEqual((await db.owner.query(
  'SELECT backend_pid,epoch FROM snake_lab.simulation_authority_v1')).rows[0],{backend_pid:authorityPid,epoch});
});


test('a silent native PostgreSQL handshake hits the startup deadline; a late checkout issues no claim',{timeout:24000},async t=>{
 const db=await lab(t),wire=await blackholeProxy(db.port);t.after(()=>wire.close());
 const pool=db.pool({port:wire.port,connectionTimeoutMillis:4000});
 let resolved=false,loss=0;
 const remove=once(pool,'remove',{signal:AbortSignal.timeout(6000)});
 void remove.catch(()=>{});
 wire.mute();const began=performance.now();
 const attempt=openDurablePostgresServer(pool,{
  accountsOptions:{authorityStartupTimeoutMs:350},onAuthorityLost:()=>{loss++;}
 }).then(app=>{resolved=true;t.after(()=>app.stop());return app;});
 await assert.rejects(attempt,{message:'authority_startup_timeout',phase:'connect'});
 const elapsed=performance.now()-began;
 assert.ok(elapsed>=300&&elapsed<1600,'application startup rejected before transport timeout: '+elapsed+' ms');
 assert.ok(wire.withheldClients()>=1,'real native startup bytes crossed into loopback proxy');
 assert.equal((await db.owner.query('SELECT count(*)::int AS n FROM snake_lab.simulation_authority_v1')).rows[0].n,0);
 wire.resume();await remove;
 assert.equal(resolved,false);assert.equal(loss,0,'startup rejection is not loss of a running runtime');
 assert.equal((await db.owner.query('SELECT count(*)::int AS n FROM snake_lab.simulation_authority_v1')).rows[0].n,0);
 assert.equal(pool.totalCount,0,'late native checkout was consumed and destroyed');
 await db.start();
});

test('native SQL claim can commit behind a silent response, but the expired startup never becomes live',{timeout:26000},async t=>{
 const db=await lab(t),original=await db.start({seconds:20,countdown:10});
 const player=await original.register('StartupDeadline_Player');
 const p=await original.enter({mode:'timed'},player.cookie),watch=await original.watch(p);t.after(()=>watch.close());
 assert.equal((await original.op(p,'start-round')).status,200);await watch.phase('countdown');
 const former=(await db.owner.query('SELECT epoch,backend_pid FROM snake_lab.simulation_authority_v1')).rows[0];
 await original.kill();
 for(let i=0;i<60;i++){
  const result=await db.owner.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE pid=$1) AS live',[former.backend_pid]);
  if(!result.rows[0].live)break;
  await delay(20);
 }
 const wire=await blackholeProxy(db.port);
 try{
  const pool=db.pool({port:wire.port,connectionTimeoutMillis:4000});
  let resolved=false,loss=0;
  await db.owner.query('BEGIN; LOCK TABLE snake_lab.simulation_authority_v1 IN SHARE MODE');
  const began=performance.now();
  const attempt=openDurablePostgresServer(pool,{
   accountsOptions:{authorityStartupTimeoutMs:1200},onAuthorityLost:()=>{loss++;}
  }).then(app=>{resolved=true;t.after(()=>app.stop());return app;});
  void attempt.catch(()=>{});
  try{
   let waiting=false;
   for(let i=0;i<45;i++){
    await db.owner.query('SELECT pg_stat_clear_snapshot()');
    const waited=await db.owner.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE 'SELECT snake_lab.claim_match_authority_v1%') AS yes");
    if(waited.rows[0].yes){waiting=true;break;}
    await delay(20);
   }
   assert.equal(waiting,true,'native claim reached the locked authority table');
   wire.mute();
  }finally{await db.owner.query('COMMIT');}
  let committed;
  for(let i=0;i<35;i++){
   committed=(await db.owner.query('SELECT epoch,backend_pid FROM snake_lab.simulation_authority_v1')).rows[0];
   if(committed.epoch!==former.epoch)break;
   await delay(15);
  }
  assert.notEqual(committed.epoch,former.epoch,'claim committed before the native response reached the app');
  await assert.rejects(attempt,{message:'authority_startup_timeout',phase:'claim'});
  const elapsed=performance.now()-began;
  assert.ok(elapsed>=1000&&elapsed<2600,'startup bounded while claim reply remains blackholed: '+elapsed+' ms');
  assert.equal(resolved,false);assert.equal(loss,0);
  assert.deepEqual((await db.owner.query('SELECT epoch,backend_pid FROM snake_lab.simulation_authority_v1')).rows[0],committed);
  // The proxy prevented client close from being forwarded upstream. Local
  // timeout is not permission to clear or work around the DB-side owner.
  await db.start(undefined,{reject:/match_authority_in_use/});
  assert.deepEqual((await db.owner.query('SELECT epoch,backend_pid FROM snake_lab.simulation_authority_v1')).rows[0],committed);
  await wire.close();
  for(let i=0;i<60;i++){
   const result=await db.owner.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE pid=$1) AS live',[committed.backend_pid]);
   if(!result.rows[0].live)break;
   await delay(20);
  }
  const replacement=await db.start();
  const newOwner=(await db.owner.query('SELECT epoch,backend_pid FROM snake_lab.simulation_authority_v1')).rows[0];
  assert.notEqual(newOwner.epoch,committed.epoch);
  assert.equal(resolved,false);assert.equal(loss,0);
  const [aborted]=await replacement.history(player.cookie);
  assert.equal(aborted.state,'aborted');assert.equal(aborted.reason,'server_restart');
  assert.deepEqual(aborted.payout,{state:'none'});
  assert.equal((await replacement.profile(player.cookie)).balance,100);
 }finally{await wire.close();}
});


test('startup supervisor reaps a real child with blackholed PG disposal before launching a fresh game',{timeout:24000},async t=>{
 const db=await lab(t),wire=await blackholeProxy(db.port);
 try{
  wire.mute();
  const stopped=await db.superviseFailedStartup({port:wire.port,connectionTimeoutMillis:10000},{
   authorityStartupTimeoutMs:350,disposalGraceMs:250
  });
  assert.equal(stopped.error,'authority_startup_timeout');assert.equal(stopped.phase,'connect');
  assert.equal(stopped.opened,false);assert.equal(stopped.forced,true);
  assert.deepEqual([stopped.code,stopped.signal],[null,'SIGKILL']);
  assert.ok(stopped.disposalMs>=200&&stopped.disposalMs<2000,'supervisor force follows bounded disposal: '+stopped.disposalMs+' ms');
  assert.ok(wire.withheldClients()>=1,'real startup bytes stalled without an upstream claim');
  assert.equal((await db.owner.query('SELECT count(*)::int AS n FROM snake_lab.simulation_authority_v1')).rows[0].n,0);
  // Keep the fault active. Replacement uses a brand-new process and pool
  // on the healthy local path, only after old child exit has been confirmed.
  const next=await db.start();
  assert.equal((await next.http('/health')).status,200);
  assert.equal((await db.owner.query('SELECT count(*)::int AS n FROM snake_lab.simulation_authority_v1')).rows[0].n,1);
 }finally{await wire.close();}
});

test('startup supervisor does not force-kill a cleanly disposed claimant or disturb the healthy owner',{timeout:24000},async t=>{
 const db=await lab(t),live=await db.start();
 const owner=(await db.owner.query('SELECT epoch,backend_pid FROM snake_lab.simulation_authority_v1')).rows[0];
 const stopped=await db.superviseFailedStartup({},{
  authorityStartupTimeoutMs:2000,disposalGraceMs:1000
 });
 assert.equal(stopped.error,'match_authority_in_use');assert.equal(stopped.phase,'none');
 assert.equal(stopped.opened,false);assert.equal(stopped.forced,false);
 assert.deepEqual([stopped.code,stopped.signal],[2,null]);
 assert.equal((await live.http('/health')).status,200);
 assert.deepEqual((await db.owner.query('SELECT epoch,backend_pid FROM snake_lab.simulation_authority_v1')).rows[0],owner);
});


test('native PostgreSQL drain fences admissions, stores the same final, and recovers blocked wallets once after clean stop',{timeout:26000},async t=>{
 const db=await lab(t),first=await db.start({seconds:.8,countdown:.65},{drainControl:true});
 const a=await first.register('PgDrain_First'),b=await first.register('PgDrain_Second');
 const host=await first.enter({mode:'timed',arena:'ice',nick:'First'},a.cookie);
 const guest=await first.enter({code:host.room,nick:'Second'},b.cookie);
 const waiting=await first.enter({mode:'timed',nick:'Waiting'});
 const [sa,sb,sw]=await Promise.all([first.watch(host),first.watch(guest),first.watch(waiting)]);
 t.after(()=>Promise.all([sa.close(),sb.close(),sw.close()]));
 await Promise.all([sa.phase('waiting'),sb.phase('waiting'),sw.phase('waiting')]);
 await db.owner.query("CREATE FUNCTION snake_lab._deny_drain_credit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture_drain_wallet' USING ERRCODE='23514'; END $$; CREATE TRIGGER deny_drain_credit BEFORE INSERT ON snake_lab.match_ledger FOR EACH ROW EXECUTE FUNCTION snake_lab._deny_drain_credit()");
 const before=(await db.owner.query('SELECT epoch,backend_pid FROM snake_lab.simulation_authority_v1')).rows[0];
 assert.equal((await first.op(host,'start-round')).status,200);
 await Promise.all([sa.phase('countdown'),sb.phase('countdown')]);
 const {result:drainFinished}=await first.drain(5000);
 for(const blocked of await Promise.all([
  first.http('/room',{data:{mode:'quick'},cookie:a.cookie}),
  first.http('/room',{data:{code:waiting.room},cookie:b.cookie}),
  first.op(waiting,'start-round')
 ])){
  assert.equal(blocked.status,503);assert.deepEqual(await blocked.json(),{error:'server_draining'});
 }
 const [fa,fb,drain]=await Promise.all([sa.phase('finished'),sb.phase('finished'),drainFinished]);
 assert.equal(fa.round.cause,fb.round.cause);assert.deepEqual(fa.round.ranking,fb.round.ranking);
 assert.equal(fa.round.ranking.length,2);
 assert.deepEqual(drain,{status:'drained',active:0,preparing:0,settling:0,unconfirmedStarts:0});
 assert.equal((await sw.phase('waiting')).round.number,0);
 const stored=(await db.owner.query('SELECT m.match_id,m.state,m.finish_payload,r.payload,r.settled_at FROM snake_lab.match_lifecycle_v1 m JOIN snake_lab.match_receipts r USING(match_id)')).rows;
 assert.equal(stored.length,1);
 const [recorded]=stored;assert.equal(recorded.state,'final');assert.equal(recorded.payload,recorded.finish_payload);assert.equal(recorded.settled_at,null);
 assert.deepEqual(JSON.parse(recorded.payload).ranking,fa.round.ranking);
 const oldHistory=await Promise.all([a,b].map(x=>first.history(x.cookie)));
 for(const [item] of oldHistory){
  assert.equal(item.id,recorded.match_id);assert.equal(item.state,'final');assert.deepEqual(item.payout,{state:'queued'});
 }
 assert.deepEqual(await Promise.all([a,b].map(async x=>(await first.profile(x.cookie)).balance)),[100,100]);
 assert.equal((await db.owner.query('SELECT count(*)::int AS n FROM snake_lab.match_ledger WHERE match_id=$1',[recorded.match_id])).rows[0].n,0);
 // A successful drain never transfers DB authority; clean stop releases it.
 await db.start(undefined,{reject:/match_authority_in_use/});
 assert.deepEqual((await db.owner.query('SELECT epoch,backend_pid FROM snake_lab.simulation_authority_v1')).rows[0],before);
 await first.stopCleanly();
 await assert.rejects(first.http('/health'));
 await db.owner.query('DROP TRIGGER deny_drain_credit ON snake_lab.match_ledger');
 const second=await db.start(undefined,{drainControl:true});
 const newer=(await db.owner.query('SELECT epoch FROM snake_lab.simulation_authority_v1')).rows[0];
 assert.notEqual(newer.epoch,before.epoch);
 let after;
 for(let i=0;i<80;i++){
  after=await Promise.all([a,b].map(async x=>(await second.history(x.cookie))[0]));
  if(after.every(x=>x.payout.state==='applied'))break;
  await delay(50);
 }
 for(let i=0;i<2;i++)assert.deepEqual(after[i],{...oldHistory[i][0],payout:{state:'applied',coins:10}});
 assert.deepEqual(await Promise.all([a,b].map(async x=>(await second.profile(x.cookie)).balance)),[110,110]);
 await second.stopCleanly();
 const third=await db.start();
 assert.deepEqual(await Promise.all([a,b].map(async x=>(await third.history(x.cookie))[0])),after);
 assert.deepEqual(await Promise.all([a,b].map(async x=>(await third.profile(x.cookie)).balance)),[110,110]);
 const payment=(await db.owner.query('SELECT (SELECT count(*)::int FROM snake_lab.match_ledger l WHERE l.match_id=r.match_id) n,r.payload,r.settled_at IS NOT NULL AS settled FROM snake_lab.match_receipts r WHERE r.match_id=$1',[recorded.match_id])).rows[0];
 assert.deepEqual(payment,{n:2,payload:recorded.payload,settled:true});
});

test('native PostgreSQL profile flags only a persisted retry of its own unsettled final',{timeout:14000},async t=>{
 const db=await lab(t),errorCodes=[];
 await db.owner.query(await readFile(new URL('./ops-explicit-block-v1.sql',import.meta.url),'utf8'));
 const pool=db.pool(undefined,{fixtureCloses:true});
 const legacyPool=db.pool(undefined,{fixtureCloses:true});
 let accounts,legacy,http;
 try{
  accounts=await openDurablePostgresAccounts(pool,{
   blockedRewardStatus:true,onAuthorityLost:e=>errorCodes.push(e.message),onError:e=>errorCodes.push(e.message)
  });
  legacy=makePostgresAccounts(legacyPool);
  http=createHttpServer(async(req,res)=>{
   const nonDurable=req.url.startsWith('/legacy/');
   if(nonDurable)req.url=req.url.slice(7);
   if(!await (nonDurable?legacy:accounts).handle(req,res)){res.writeHead(404);res.end();}
  });
  http.listen(0,'127.0.0.1');await once(http,'listening');
  const route=async(path,{cookie,body,nonDurable=false}={})=>{
   const response=await fetch('http://127.0.0.1:'+http.address().port+
    (nonDurable?'/legacy':'')+'/api/account/'+path,{
    method:body?'POST':'GET',signal:AbortSignal.timeout(3000),
    headers:{...(cookie?{cookie}:{}),...(body?{'content-type':'application/json'}:{})},
    body:body?JSON.stringify(body):undefined
   });
   return {status:response.status,body:await response.json(),cookie:response.headers.get('set-cookie')?.split(';',1)[0]};
  };
  const register=async username=>{
   const r=await route('register',{body:{username,password:randomUUID()}});
   assert.equal(r.status,201);return {id:r.body.id,cookie:r.cookie};
  };
  const read=async(account,path='me',nonDurable=false)=>{
   const r=await route(path,{cookie:account.cookie,nonDurable});
   assert.equal(r.status,200);return r.body;
  };
  const owner=await register('RetryPg_Owner'),other=await register('RetryPg_Other');
  const row=async id=>(await db.owner.query(`
   SELECT r.attempts,r.settled_at IS NOT NULL AS settled,r.payload=m.finish_payload AS exact
   FROM snake_lab.match_receipts r JOIN snake_lab.match_lifecycle_v1 m USING(match_id)
   WHERE r.match_id=$1`,[id])).rows[0];
  const matchId='pg-pending-retry-fixture',freshId='pg-fresh-other-fixture',abortedId='pg-aborted-retry-fixture';
  const descriptor=(matchId,account,seat,arena='ice')=>({
   matchId,room:'RETRY7',round:1,arena,seed:19,rulesVersion:'fixture-v1',
   roster:[{seat,account:account.id}]
  });
  async function finish(matchId,account,seat,arena='ice'){
   await accounts.beginTimedMatch(descriptor(matchId,account,seat,arena));
   assert.equal(await accounts.commitTimedFinal({matchId,arena,cause:'time',rewardPolicy:'daily-cap-v1',
    finishedAt:Date.now(),ranking:[{id:seat,nick:'Fixture',score:4,rank:1}],
    awards:[{userId:account.id,coins:10,seat}]}),true);
  }
  await finish(matchId,owner,'seat-owner');
  await finish(freshId,other,'seat-other','night');
  await accounts.beginTimedMatch(descriptor(abortedId,owner,'seat-abort','night'));
  assert.equal(await accounts.abortTimedStart(abortedId),true);
  const ownStatus=(await read(owner,'matches')).matches.find(m=>m.id===matchId);
  const otherStatus=(await read(other,'matches')).matches.find(m=>m.id===freshId);
  const abortStatus=(await read(owner,'matches')).matches.find(m=>m.id===abortedId);
  const normal={arena:'ice',startedAt:ownStatus.startedAt,state:'final',score:4,rank:1,players:1};
  const fresh={...normal,arena:'night',startedAt:otherStatus.startedAt};
  const aborted={arena:'night',startedAt:abortStatus.startedAt,state:'aborted',reason:'roster_changed'};
  const noHistory={matches:[],nextCursor:null};
  const byState=rows=>[...rows].sort((a,b)=>a.state.localeCompare(b.state));
  assert.deepEqual(await row(matchId),{attempts:0,settled:false,exact:true});
  assert.deepEqual(byState((await read(owner)).pendingMatches),[aborted,normal]);
  assert.deepEqual((await read(other)).pendingMatches,[fresh]);
  assert.equal((await route('me')).status,401);

  // The actual worker catches this fixture-only credit failure, rolling back
  // wallet/ledger writes and saving retry metadata on that exact receipt.
  await db.owner.query(`
   CREATE FUNCTION snake_lab._deny_fixture_retry() RETURNS trigger LANGUAGE plpgsql AS $$
   BEGIN IF NEW.match_id='pg-pending-retry-fixture' THEN
     RAISE EXCEPTION 'fixture_hidden_credit_failure' USING ERRCODE='23514';
   END IF; RETURN NEW; END $$;
   CREATE TRIGGER deny_fixture_retry BEFORE INSERT ON snake_lab.match_ledger
   FOR EACH ROW EXECUTE FUNCTION snake_lab._deny_fixture_retry()`);
  assert.equal(await accounts.drainMatchOutbox(1),0);
  assert.deepEqual(await row(matchId),{attempts:1,settled:false,exact:true});
  assert.deepEqual(await row(freshId),{attempts:0,settled:false,exact:true});
  const waiting=await read(owner);
  assert.equal(waiting.balance,100);
  assert.deepEqual(byState(waiting.pendingMatches),[aborted,{...normal,payoutDelayed:true}]);
  assert.deepEqual(waiting.recentMatches,[]);
  assert.deepEqual(await read(owner,'history'),noHistory);
  assert.deepEqual((await read(owner,'matches')).matches.find(m=>m.id===matchId),ownStatus);
  assert.deepEqual((await read(other)).pendingMatches,[fresh]);
  assert.deepEqual((await read(other,'matches')).matches,[otherStatus]);
  assert.equal(Object.hasOwn(await read(owner,'me',true),'pendingMatches'),false,'non-durable profile shape stays unchanged');

  await db.owner.query("UPDATE snake_lab.match_receipts SET ops_block_reason='invariant_review',ops_block_generation=1 WHERE match_id=$1",[matchId]);
  const blocked=await read(owner);
  assert.equal(blocked.balance,100);
  assert.deepEqual(blocked.recentMatches,[]);
  assert.deepEqual(byState(blocked.pendingMatches),[aborted,{...normal,payoutBlocked:true}]);
  assert.ok(!JSON.stringify(blocked).includes(matchId));
  assert.ok(!JSON.stringify(blocked).includes('invariant_review'));
  assert.deepEqual((await read(other)).pendingMatches,[fresh]);
  assert.equal(await accounts.drainMatchOutbox(),1); // The other match may settle normally.
  assert.deepEqual(await row(matchId),{attempts:1,settled:false,exact:true});
  assert.equal((await read(owner)).balance,100);
  await db.owner.query("UPDATE snake_lab.match_receipts SET ops_block_reason=NULL WHERE match_id=$1",[matchId]);
  assert.deepEqual(byState((await read(owner)).pendingMatches),[aborted,{...normal,payoutDelayed:true}]);
  await db.owner.query('DROP TRIGGER deny_fixture_retry ON snake_lab.match_ledger');
  const stop=Date.now()+4500;
  let paid;
  do{
   await accounts.drainMatchOutbox();
   paid=await read(owner);
   if(paid.balance===110)break;
   await delay(25);
  }while(Date.now()<stop);
  assert.equal(paid.balance,110);
  assert.deepEqual(paid.pendingMatches,[aborted]);
  assert.equal(paid.recentMatches.length,1);assert.equal(paid.recentMatches[0].coins,10);
  assert.deepEqual(await read(owner,'history'),{matches:paid.recentMatches,nextCursor:null});
  assert.deepEqual((await read(owner,'matches')).matches.find(m=>m.id===matchId),
   {...ownStatus,payout:{state:'applied',coins:10}});
  assert.equal(await accounts.drainMatchOutbox(),0);
  assert.deepEqual(await row(matchId),{attempts:1,settled:true,exact:true});
  assert.deepEqual(await read(owner),paid);
  assert.deepEqual((await db.owner.query('SELECT player_id::float8 AS id,coins FROM snake_lab.match_ledger WHERE match_id=$1',[matchId])).rows,
   [{id:owner.id,coins:10}]);
  assert.deepEqual((await read(other)).pendingMatches,[]);
  assert.deepEqual(errorCodes,['match_settlement_deferred']);
 }finally{
  if(http?.listening)await new Promise(resolve=>http.close(resolve));
  await Promise.all([accounts?accounts.close():pool.end(),legacy?legacy.close():legacyPool.end()]);
 }
});
