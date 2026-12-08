import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import {Client} from 'pg';
import {makeRankedLedger} from './ranked-ledger.mjs';
import {makeRankedDuel,stepRankedDuel,rankedMmrSettlement} from '../../online/ranked-policy.mjs';

const host='127.0.0.1';
const digest=decision=>createHash('sha256').update(JSON.stringify(decision)).digest('hex');
const reserve=async()=>{
 const s=createServer().listen(0,host);await once(s,'listening');
 const port=s.address().port;await new Promise((ok,no)=>s.close(e=>e?no(e):ok()));return port;
};
async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'snake-ranked-ledger-'));
 const port=await reserve(),password=randomBytes(24).toString('hex');
 const engine=new EmbeddedPostgres({databaseDir:join(root,'database'),port,user:'snakeqa',password:randomBytes(24).toString('hex'),
  persistent:true,authMethod:'scram-sha-256',initdbFlags:['--locale=C','--encoding=UTF8'],
  postgresFlags:['-c','listen_addresses='+host,'-c','unix_socket_directories=','-c','fsync=on','-c','synchronous_commit=on'],
  onLog(){},onError(){}});
 let started=false;
 const cleanups=new Set();
 const release=async client=>{if(cleanups.delete(client))await client.end();};
 t.after(async()=>{
  try{
   for(const c of [...cleanups].reverse())await release(c);
  }finally{try{if(started)await engine.stop();}finally{await rm(root,{recursive:true,force:true});}}
 });
 await engine.initialise();await engine.start();started=true;
 const owner=engine.getPgClient('postgres',host);await owner.connect();cleanups.add(owner);
 await owner.query("SET statement_timeout='5s'");
 const native=(await owner.query("SELECT host(inet_server_addr()) AS host,current_setting('server_version_num') AS version")).rows[0];
 assert.equal(native.host,host);assert.match(native.version,/^17[0-9]{4}$/);
 await owner.query("CREATE ROLE snake_runtime LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+password+"'");
 for(const file of ['schema.sql','account-schema.sql','runtime-grants.sql','lifecycle-v1.sql','ranked-ledger-v1.sql']){
  await owner.query(await readFile(new URL(file,import.meta.url),'utf8'));
 }
 for(let id=1;id<=4;id++){
  const name='SyntheticRanked'+id;
  await owner.query('INSERT INTO snake_lab.players(id,balance) VALUES($1,$2)',[id,100+id]);
  await owner.query(`INSERT INTO snake_lab.account_profile(id,name,name_key,salt,verifier,created_at)
  VALUES($1,$2,lower($2),repeat('a',32),repeat('b',128),1)`,[id,name]);
 }
 async function runtime(){
  const c=new Client({host,port,user:'snake_runtime',password,database:'postgres',connectionTimeoutMillis:4000,statement_timeout:5000});
  await c.connect();cleanups.add(c);return c;
 }
 async function claim(c){
  const epoch=randomUUID();await c.query('SELECT snake_lab.claim_match_authority_v1($1)',[epoch]);
  return {epoch,store:makeRankedLedger(c,epoch)};
 }
 return {owner,runtime,claim,release};
}
const declined=(promise,why)=>assert.rejects(promise,error=>error.message===why);
const data=(matchId,accountIds=[1,2],seasonId='season_lab_1')=>({matchId,accountIds,seasonId});
const outcome=(kind,cause,winnerAccountId=null)=>({kind,cause,winnerAccountId});
const first='rank_fixture_one',second='rank_fixture_two',expired='rank_fixture_stale';
const summary=async(owner,table)=>((await owner.query(`SELECT count(*)::integer AS n FROM snake_lab.${table}`)).rows[0].n);
const ratings=async owner=>(await owner.query('SELECT account_id::int AS account_id,rating,revision::int AS revision FROM snake_lab.ranked_rating_v1 ORDER BY account_id')).rows;
const wallets=async owner=>(await owner.query('SELECT balance FROM snake_lab.players ORDER BY id')).rows.map(row=>row.balance);

test('PostgreSQL ranked duel fixes reservations and paired revisions, settles once, and recovers after authority loss',async t=>{
 const {owner,runtime,claim,release}=await fixture(t);
 const original=await runtime(),outside=await runtime();
 const {epoch,store}=await claim(original);
 assert.equal((await outside.query("SELECT has_table_privilege('snake_lab.ranked_rating_v1','UPDATE') AS mut")).rows[0].mut,false);
 await declined(makeRankedLedger(outside,epoch).start(data(first)),'authority_lost');
 await declined(store.start(data(first,[1,7])),'ranked_account_required');
 await declined(store.start(data(first,[1,1])),'invalid_ranked_start');

 const login=await store.start(data(first,[2,1]));
 assert.deepEqual(login,{matchId:first,seasonId:'season_lab_1',ownerEpoch:epoch,state:'started',cause:null,
  winnerAccountId:null,receiptDigest:null,players:[{accountId:1,rating:1000,revision:0,delta:null},
   {accountId:2,rating:1000,revision:0,delta:null}]});
 assert.deepEqual(await store.start(data(first)),login);
 await declined(store.start(data(first,[1,2],'season_lab_2')),'ranked_start_conflict');
 await declined(store.start(data(second,[2,3])),'ranked_account_busy');
 assert.equal(await summary(owner,'ranked_active_v1'),2);

 const state=stepRankedDuel(makeRankedDuel({now:100,players:login.players.map(({delta,...player})=>player)}),{
  now:110,physical:{timerExpired:false,players:[{accountId:1,alive:true,score:1},{accountId:2,alive:false,score:2}]}});
 const receipt=state.result, proof=digest(state);
 const expected=rankedMmrSettlement(state);
 assert.deepEqual(expected.map(p=>p.delta),[12,-12]);
 await declined(store.settle(first,outcome('rated','eliminated',3),proof),'invalid_ranked_receipt');
 // A test-only operator causes a stale revision for the second account.
 // The first UPDATE executes before the second CAS fails, so a failed
 // function statement must leave the first account and receipt untouched.
 await owner.query('UPDATE snake_lab.ranked_rating_v1 SET revision=1 WHERE account_id=2');
 await declined(store.settle(first,receipt,proof),'ranked_revision_changed');
 assert.deepEqual(await ratings(owner),[{account_id:1,rating:1000,revision:0},{account_id:2,rating:1000,revision:1}]);
 assert.equal((await store.read(first)).state,'started');
 assert.equal(await summary(owner,'ranked_event_v1'),0);
 assert.equal(await summary(owner,'ranked_active_v1'),2);
 await owner.query('UPDATE snake_lab.ranked_rating_v1 SET revision=0 WHERE account_id=2');
 const [applied,replay]=await Promise.all([store.settle(first,receipt,proof),store.settle(first,receipt,proof)]);
 assert.deepEqual(replay,applied);
 assert.equal(applied.receiptDigest,proof);
 assert.deepEqual(applied.players.map(player=>player.delta),[12,-12]);
 assert.deepEqual(await ratings(owner),expected.map(p=>({account_id:p.accountId,rating:p.ratingAfter,revision:p.revisionAfter})));
 await declined(store.settle(first,receipt,digest({other:true})),'ranked_receipt_conflict');
 await declined(store.settle(first,outcome('rated','eliminated',2),proof),'ranked_receipt_conflict');

 const afterStart=await store.start(data(second,[2,1],'season_lab_2'));
 assert.deepEqual(afterStart.players.map(p=>[p.rating,p.revision]),[[1012,1],[988,1]]);
 assert.equal((await store.read(first)).seasonId,'season_lab_1');
 const drawState=stepRankedDuel(makeRankedDuel({now:110,players:afterStart.players.map(({delta,...player})=>player)}),{
  now:120,physical:{timerExpired:true,players:[{accountId:1,alive:true,score:3},{accountId:2,alive:true,score:3}]}});
 const draw=await store.settle(second,drawState.result,digest(drawState));
 assert.deepEqual(draw.players.map(p=>p.delta),rankedMmrSettlement(drawState).map(p=>p.delta));
 const beforeVoid=await ratings(owner);
 const voidMatch='rank_fixture_void';
 await store.start(data(voidMatch));
 const voided=await store.settle(voidMatch,outcome('void','double_disconnect_void'),digest({kind:'void'}));
 assert.equal(voided.state,'void');assert.deepEqual(voided.players.map(p=>p.delta),[null,null]);
 assert.deepEqual(await ratings(owner),beforeVoid);
 assert.equal(await summary(owner,'ranked_event_v1'),4);

 await store.start(data(expired,[2,3]));
 await release(original);
 const replacement=await runtime(),newOwner=await claim(replacement);
 assert.notEqual(newOwner.epoch,epoch);
 const fresh=newOwner.store;
 await declined(fresh.start(data('rank_fixture_busy',[3,4])),'ranked_account_busy');
 assert.equal(await fresh.recoverAbandoned(),1);
 assert.equal(await fresh.recoverAbandoned(),0);
 assert.equal((await fresh.read(expired)).state,'aborted');
 assert.equal((await fresh.read(expired)).cause,'technical_abort');
 assert.equal((await fresh.read(expired)).receiptDigest,null);
 assert.deepEqual(await fresh.read(first),applied);
 await declined(fresh.settle(expired,receipt,proof),'ranked_start_missing_or_stale');
 const unlocked=await fresh.start(data('rank_fixture_new',[2,3]));
 assert.equal(unlocked.state,'started');
 assert.equal(unlocked.players[1].rating,1000);assert.equal(unlocked.players[1].revision,0);
 assert.deepEqual(await wallets(owner),[101,102,103,104]);
 assert.equal(await summary(owner,'account_event'),0);
 assert.equal(await summary(owner,'match_history'),0);
 assert.equal(await summary(owner,'match_receipts'),0);
});

test('two actual ready players run Night physics and only one durable MMR receipt releases the seats',async t=>{
 const {owner,runtime,claim}=await fixture(t);
 const holder=await runtime(),{store}=await claim(holder);
 const {createRankedReadyQueue}=await import('../../online/ranked-ready-queue.mjs');
 const {makeRankedLocalCoordinator}=await import('../../online/ranked-local-coordinator.mjs');
 let now=1000,starts=0,writes=0;
 const queue=createRankedReadyQueue({now:()=>now,makeId:()=> 'synthetic-native-duel'});
 for(const accountId of [1,2])assert.equal(queue.enqueue({
  accountId,rating:1000,revision:0,eligiblePriorMatches:10,allowed:true
 }).outcome,'enrolled');
 assert.equal(queue.tick(),1);
 const id=queue.read(1).proposalId;
 assert.equal(queue.accept(1,id).outcome,'ready');
 const {handoff}=queue.accept(2,id);
 const ledger={
  async start(...args){starts++;return store.start(...args);},
  async settle(...args){
   writes++;
   const row=await store.settle(...args);
   if(writes===1)throw Error('fixture_missing_settlement_response');
   return row;
  },
  read:store.read
 };
 const game=makeRankedLocalCoordinator({queue,ledger,seasonId:'season_laboratory',now:()=>now,makeSeed:()=>819});
 const ready=await game.start(handoff,['LabOne','LabTwo']);
 assert.equal(ready.state,'running');assert.equal(starts,1);
 assert.equal((await game.start(handoff,['LabOne','LabTwo'])).state,'already_held');
 assert.equal(queue.read(2).state,'handoff');
 const seat=ready.seats.find(p=>p.accountId===1);
 const firstInput={...seat,seq:1,angle:Math.PI};
 assert.equal(game.input(id,firstInput,now),'disabled');
 for(let i=0;i<75;i++){now+=40;game.tick(id,now);}
 assert.equal(game.view(id).snapshot.phase,'active');
 assert.equal(game.input(id,firstInput,now),'ok');
 assert.equal(game.input(id,firstInput,now),'stale');
 assert.equal(game.input(id,{...firstInput,seq:2,accountId:2},now),'seat_mismatch');
 const before=game.view(id).snapshot.players.find(p=>p.id===seat.seatId).x;
 now+=40;game.tick(id,now);
 assert.notEqual(game.view(id).snapshot.players.find(p=>p.id===seat.seatId).x,before);
 // Steer only one snake; ordinary arena physics decides the finish.
 for(let i=0;i<1500&&game.view(id).state==='running';i++){now+=40;game.tick(id,now);}
 assert.equal(game.view(id).state,'needs_settlement');
 assert.equal((await store.read('rank_'+id)).state,'started');
 assert.equal(game.view(id).snapshot,undefined);
 assert.equal(queue.read(2).state,'handoff');
 assert.equal((await game.settle(id)).state,'settlement_unconfirmed');
 assert.equal(queue.read(1).state,'handoff');
 const confirmed=await game.reconcile(id);
 assert.equal(confirmed.state,'confirmed');
 assert.equal(confirmed.receipt.state,'rated');
 assert.equal(confirmed.receipt.players.reduce((sum,p)=>sum+p.delta,0),0);
 assert.equal(queue.read(1).state,'idle');
 assert.equal(queue.read(2).state,'idle');
 assert.equal(writes,1);
 assert.equal(await summary(owner,'ranked_event_v1'),2);
 assert.deepEqual(await wallets(owner),[101,102,103,104]);
 assert.equal(await summary(owner,'match_history'),0);
});
