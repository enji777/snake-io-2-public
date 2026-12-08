import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import EmbeddedPostgres from 'embedded-postgres';
import {Client} from 'pg';
import {makeRankedLedger} from './ranked-ledger.mjs';
import {makeRankedReview,RANKED_REVIEW_WINDOW_MS} from './ranked-review.mjs';

const host='127.0.0.1';
const noTicket=canSubmit=>({canSubmit,ticket:null});
const unknownMatch='rank_review_unknown';
async function reserve(){
 const server=createServer().listen(0,host);
 await once(server,'listening');
 const port=server.address().port;
 await new Promise((ok,no)=>server.close(error=>error?no(error):ok()));
 return port;
}

async function fixture(t){
 const dir=await mkdtemp(join(tmpdir(),'snake-ranked-review-'));
 const port=await reserve(),password=randomBytes(24).toString('hex');
 const engine=new EmbeddedPostgres({databaseDir:join(dir,'database'),port,user:'snakeqa',
  password:randomBytes(24).toString('hex'),persistent:true,authMethod:'scram-sha-256',
  initdbFlags:['--locale=C','--encoding=UTF8'],
  postgresFlags:['-c','listen_addresses='+host,'-c','unix_socket_directories=','-c','fsync=on','-c','synchronous_commit=on'],
  onLog(){},onError(){}});
 const clients=[];let running=false;
 t.after(async()=>{
  try{for(const client of clients.reverse())await client.end();}
  finally{try{if(running)await engine.stop();}finally{await rm(dir,{recursive:true,force:true});}}
 });
 await engine.initialise();await engine.start();running=true;
 const owner=engine.getPgClient('postgres',host);clients.push(owner);await owner.connect();
 const version=(await owner.query("SELECT host(inet_server_addr()) AS host,current_setting('server_version_num') AS version")).rows[0];
 assert.equal(version.host,host);assert.match(version.version,/^17[0-9]{4}$/);
 await owner.query("CREATE ROLE snake_runtime LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+password+"'");
 const apply=async name=>owner.query(await readFile(new URL(name,import.meta.url),'utf8'));
 for(const path of ['schema.sql','account-schema.sql','runtime-grants.sql','lifecycle-v1.sql','ranked-ledger-v1.sql','ranked-review-v1.sql'])await apply(path);
 for(let id=1;id<=4;id++){
  const name='SyntheticReview'+id;
  await owner.query('INSERT INTO snake_lab.players(id,balance) VALUES($1,$2)',[id,100+id]);
  await owner.query(`INSERT INTO snake_lab.account_profile(id,name,name_key,salt,verifier,created_at)
    VALUES($1,$2,lower($2),repeat('a',32),repeat('b',128),1)`,[id,name]);
 }
 async function runtime(){
  const c=new Client({host,port,user:'snake_runtime',password,database:'postgres',connectionTimeoutMillis:4000,statement_timeout:5000});
  clients.push(c);await c.connect();return c;
 }
 const authority=await runtime(),reader=await runtime(),epoch=randomUUID();
 await authority.query('SELECT snake_lab.claim_match_authority_v1($1)',[epoch]);
 const ledger=makeRankedLedger(authority,epoch);
 let serial=0;
 async function duel({accounts=[1,2],winner=null,state='rated'}={}){
  const matchId='rank_review_fixture_'+String(++serial);
  await ledger.start({matchId,seasonId:'review_fixture',accountIds:accounts});
  if(state==='started')return matchId;
  const cause=state==='void'?'double_disconnect_void':state==='aborted'?'technical_abort':'time';
  const evidence=createHash('sha256').update(matchId).digest('hex');
  await ledger.settle(matchId,{kind:state,cause,winnerAccountId:winner},evidence);
  return matchId;
 }
 return {owner,reader,runtime,duel,applyBoard:()=>apply('ranked-board-v1.sql')};
}

async function ledgerState(owner){
 return (await owner.query(`SELECT
  (SELECT jsonb_agg(r ORDER BY r.account_id) FROM snake_lab.ranked_rating_v1 r) AS ratings,
  (SELECT jsonb_agg(e ORDER BY e.match_id,e.account_id) FROM snake_lab.ranked_event_v1 e) AS events,
  (SELECT jsonb_agg(d ORDER BY d.match_id) FROM snake_lab.ranked_duel_v1 d) AS duels,
  (SELECT jsonb_agg(p ORDER BY p.id) FROM snake_lab.players p) AS wallets,
  (SELECT count(*)::int FROM snake_lab.match_receipts) AS ordinary_receipts`)).rows[0];
}

test('native review accepts one private ticket per participant only for a trustworthy rated finish in 24 hours',async t=>{
 const {owner,reader,runtime,duel,applyBoard}=await fixture(t);
 const first=makeRankedReview(reader),second=makeRankedReview(await runtime());
 const undated=await duel({winner:1});
 assert.deepEqual(await first.mine(1,undated),noTicket(false));
 await assert.rejects(first.submit(1,undated,'result'),/ranked_review_unavailable/);
 await applyBoard(); // Does not invent dates for preceding ledger events.
 assert.deepEqual(await second.mine(1,undated),noTicket(false));

 const now=Date.now();
 const fresh=await duel({winner:2});
 const boundary=await duel();
 const tooOld=await duel();
 const future=await duel();
 const skewed=await duel();
 const missingPeer=await duel();
 const voided=await duel({state:'void'});
 const aborted=await duel({state:'aborted'});
 const incomplete=await duel({accounts:[3,4],state:'started'});
 const changeTime=(matchId,at,accountId=null)=>owner.query(
  "UPDATE snake_lab.ranked_event_v1 SET settled_at=to_timestamp($2::float8/1000) WHERE match_id=$1 AND ($3::bigint IS NULL OR account_id=$3)",
  [matchId,at,accountId]);
 await changeTime(boundary,now-RANKED_REVIEW_WINDOW_MS+5_000);
 await changeTime(tooOld,now-RANKED_REVIEW_WINDOW_MS-5_000);
 await changeTime(future,now+60_000);
 await changeTime(skewed,now-10_000,1);
 await owner.query('DELETE FROM snake_lab.ranked_event_v1 WHERE match_id=$1 AND account_id=2',[missingPeer]);

 assert.equal((await reader.query("SELECT has_table_privilege('snake_lab.ranked_review_ticket_v1','SELECT,INSERT,UPDATE,DELETE') AS grants")).rows[0].grants,false);
 assert.equal((await reader.query("SELECT has_function_privilege('public','snake_lab.read_ranked_review_v1(bigint,text)','EXECUTE') AS callable")).rows[0].callable,false);
 assert.equal((await reader.query("SELECT has_function_privilege('snake_lab._ranked_review_settled_at_v1(bigint,text)','EXECUTE') AS callable")).rows[0].callable,false);
 await assert.rejects(reader.query('SELECT * FROM snake_lab.ranked_review_ticket_v1'),{code:'42501'});

 const unavailable=[undated,tooOld,future,skewed,missingPeer,voided,aborted,incomplete,unknownMatch];
 for(const matchId of unavailable){
  assert.deepEqual(await first.mine(1,matchId),noTicket(false));
  await assert.rejects(first.submit(1,matchId,'result'),/ranked_review_unavailable/);
 }
 assert.deepEqual(await first.mine(3,incomplete),noTicket(false));
 assert.deepEqual(await first.mine(3,fresh),noTicket(false));
 await assert.rejects(first.submit(3,fresh,'result'),/ranked_review_unavailable/);
 assert.deepEqual(await second.mine(1,boundary),noTicket(true));
 await assert.rejects(first.submit(1,fresh,'free text is unsupported'),/invalid_ranked_review/);
 await assert.rejects(first.mine('1',fresh),/invalid_ranked_review/);
 await assert.rejects(reader.query('SELECT snake_lab.submit_ranked_review_v1(1,$1,$2)',[fresh,'not a preset']),/invalid_ranked_review/);
 await reader.query('BEGIN READ ONLY');
 try {assert.deepEqual(await first.mine(1,fresh),noTicket(true));}
 finally{await reader.query('ROLLBACK');}

 const before=await ledgerState(owner);
 const started=Date.now()-1_000;
 const [newTicket,replay]=await Promise.all([
  first.submit(1,fresh,'connection'),second.submit(1,fresh,'connection'),
 ]);
 assert.deepEqual(replay,newTicket);
 assert.deepEqual(Object.keys(newTicket).sort(),['canSubmit','ticket']);
 assert.deepEqual(Object.keys(newTicket.ticket).sort(),['createdAt','reason','status']);
 assert.equal(newTicket.canSubmit,false);
 assert.equal(newTicket.ticket.reason,'connection');
 assert.equal(newTicket.ticket.status,'open');
 assert.ok(newTicket.ticket.createdAt>=started&&newTicket.ticket.createdAt<=Date.now()+1_000);
 assert.deepEqual(await first.mine(1,fresh),newTicket);
 assert.deepEqual(await first.mine(2,fresh),noTicket(true));
 assert.deepEqual(await second.mine(3,fresh),noTicket(false));
 await assert.rejects(first.submit(1,fresh,'conduct'),/ranked_review_conflict/);
 assert.equal((await second.submit(2,fresh,'result')).ticket.reason,'result');
 assert.deepEqual(await second.mine(1,fresh),newTicket);
 assert.deepEqual(await ledgerState(owner),before);
 assert.equal((await owner.query('SELECT count(*)::int AS count FROM snake_lab.ranked_review_ticket_v1')).rows[0].count,2);

 await changeTime(fresh,now-RANKED_REVIEW_WINDOW_MS-5_000);
 assert.deepEqual(await second.submit(1,fresh,'connection'),newTicket);
 assert.deepEqual(await second.mine(1,fresh),newTicket);
 await assert.rejects(second.submit(1,fresh,'result'),/ranked_review_conflict/);
 assert.equal((await owner.query('SELECT count(*)::int AS count FROM snake_lab.ranked_review_ticket_v1')).rows[0].count,2);
});

test('server review adapter rejects unconfirmed, malformed or overbroad projections',async()=>{
 const ticket={reason:'result',status:'open',createdAt:Date.now()};
 for(const value of [
  {canSubmit:true,ticket},{canSubmit:false,ticket:{...ticket,accountId:7}},
  {canSubmit:false,ticket:{...ticket,reason:'other'}},{canSubmit:false,ticket:{...ticket,createdAt:'yesterday'}},
  {canSubmit:false,ticket:{...ticket,status:'resolved'}},{canSubmit:false,ticket:null,opponent:'Hidden'},
 ]){
  const mock=makeRankedReview({query:async(sql,params)=>{
   assert.match(sql,/^SELECT snake_lab\.read_ranked_review_v1/);
   assert.deepEqual(params,[1,unknownMatch]);
   return {rows:[{value}]};
  }});
  await assert.rejects(mock.mine(1,unknownMatch),/ranked_review_unavailable/);
 }
 const noResponse=makeRankedReview({query:async()=>({rows:[{value:noTicket(false)}]})});
 await assert.rejects(noResponse.submit(1,unknownMatch,'result'),/ranked_review_unavailable/);
});
