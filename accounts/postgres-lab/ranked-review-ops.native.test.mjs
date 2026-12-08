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
import {makeRankedReview} from './ranked-review.mjs';
import {makeRankedReviewOps,RANKED_REVIEW_CASE_MAX_LIMIT} from './ranked-review-ops.mjs';

const host='127.0.0.1';
async function reserve(){
 const server=createServer().listen(0,host);
 await once(server,'listening');
 const port=server.address().port;
 await new Promise((ok,no)=>server.close(error=>error?no(error):ok()));
 return port;
}

async function fixture(t){
 const dir=await mkdtemp(join(tmpdir(),'snake-review-operator-'));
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
 for(const user of ['snake_runtime','reviewer_one','reviewer_two','review_outsider','review_mixed'])
  await owner.query("CREATE ROLE "+user+" LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+password+"'");
 await owner.query('CREATE ROLE snake_review_operator NOLOGIN');
 await owner.query('GRANT snake_review_operator TO reviewer_one,reviewer_two,review_mixed');
 await owner.query('GRANT snake_runtime TO review_mixed');
 const apply=async name=>owner.query(await readFile(new URL(name,import.meta.url),'utf8'));
 for(const path of ['schema.sql','account-schema.sql','runtime-grants.sql','lifecycle-v1.sql','ranked-ledger-v1.sql',
  'ranked-board-v1.sql','ranked-review-v1.sql'])await apply(path);
 for(let id=1;id<=4;id++){
  const name='SyntheticReviewer'+id;
  await owner.query('INSERT INTO snake_lab.players(id,balance) VALUES($1,$2)',[id,100+id]);
  await owner.query(`INSERT INTO snake_lab.account_profile(id,name,name_key,salt,verifier,created_at)
    VALUES($1,$2,lower($2),repeat('a',32),repeat('b',128),1)`,[id,name]);
 }
 async function login(user){
  const c=new Client({host,port,user,password,database:'postgres',connectionTimeoutMillis:4000,statement_timeout:5000});
  clients.push(c);await c.connect();return c;
 }
 const authority=await login('snake_runtime'),playerDb=await login('snake_runtime'),epoch=randomUUID();
 await authority.query('SELECT snake_lab.claim_match_authority_v1($1)',[epoch]);
 const ledger=makeRankedLedger(authority,epoch);
 let serial=0;
 async function duel(accounts=[1,2]){
  const matchId='rank_review_ops_fixture_'+String(++serial);
  await ledger.start({matchId,seasonId:'review_fixture',accountIds:accounts});
  const evidence=createHash('sha256').update(matchId).digest('hex');
  await ledger.settle(matchId,{kind:'rated',cause:'time',winnerAccountId:accounts[0]},evidence);
  return matchId;
 }
 return {owner,playerDb,login,duel,applyOps:()=>apply('ranked-review-ops-v1.sql')};
}

async function gameState(owner){
 return (await owner.query(`SELECT
  (SELECT jsonb_agg(r ORDER BY r.account_id) FROM snake_lab.ranked_rating_v1 r) AS ratings,
  (SELECT jsonb_agg(e ORDER BY e.match_id,e.account_id) FROM snake_lab.ranked_event_v1 e) AS events,
  (SELECT jsonb_agg(d ORDER BY d.match_id) FROM snake_lab.ranked_duel_v1 d) AS duels,
  (SELECT jsonb_agg(p ORDER BY p.id) FROM snake_lab.players p) AS wallets,
  (SELECT count(*)::int FROM snake_lab.match_receipts) AS ordinary_receipts`)).rows[0];
}

test('native review queue allows separately named operators, retains immutable audit and has no rating/wallet effect',async t=>{
 const {owner,playerDb,login,duel,applyOps}=await fixture(t);
 const player=makeRankedReview(playerDb);
 const first=await duel(),second=await duel(),third=await duel([3,4]);
 const original=await player.submit(1,first,'connection');
 assert.equal(original.ticket.status,'open'); // Existing intake before optional workflow.
 await applyOps();
 assert.deepEqual(await player.mine(1,first),original);
 const waitUntilLaterCase=()=>owner.query('SELECT pg_sleep(0.010)');
 await waitUntilLaterCase();
 await player.submit(2,second,'result');
 await waitUntilLaterCase();
 await player.submit(3,third,'conduct');

 const one=await login('reviewer_one'),two=await login('reviewer_two');
 const outsider=await login('review_outsider'),mixed=await login('review_mixed');
 const ops1=makeRankedReviewOps(one),ops2=makeRankedReviewOps(two);
 const trusted=await ops1.list();
 assert.equal(trusted.rows.length,3);
 assert.deepEqual(trusted.rows.map(row=>[row.matchId,row.reason,row.status]),[
  [first,'connection','open'],[second,'result','open'],[third,'conduct','open'],
 ]);
 assert.deepEqual(await ops2.list({limit:1}),{rows:[trusted.rows[0]]});
 assert.equal(trusted.rows[0].createdAt,original.ticket.createdAt);
 assert.deepEqual(Object.keys(trusted.rows[0]).sort(),['caseId','createdAt','decision','matchId','reason','resolvedAt','status']);
 assert.equal(trusted.rows[0].decision,null);
 assert.equal(trusted.rows[0].resolvedAt,null);
 assert.equal((await owner.query("SELECT has_function_privilege('public','snake_lab.list_ranked_review_cases_v1(integer)','EXECUTE') AS callable")).rows[0].callable,false);
 for(const connection of [playerDb,outsider,mixed,owner]){
  const other=makeRankedReviewOps(connection);
  await assert.rejects(other.list(),{code:'42501'});
  await assert.rejects(other.resolve(trusted.rows[0].caseId,'reviewed_no_change'),{code:'42501'});
 }
 assert.equal((await one.query("SELECT has_table_privilege('snake_lab.ranked_review_resolution_v1','SELECT,INSERT,UPDATE,DELETE') AS grants")).rows[0].grants,false);
 assert.equal((await one.query("SELECT has_table_privilege('snake_lab.ranked_review_ticket_v1','SELECT,INSERT,UPDATE,DELETE') AS grants")).rows[0].grants,false);
 assert.equal((await one.query("SELECT has_table_privilege('snake_lab.ranked_rating_v1','SELECT,INSERT,UPDATE,DELETE') AS grants")).rows[0].grants,false);
 assert.equal((await one.query("SELECT has_function_privilege('snake_lab.read_ranked_review_v1(bigint,text)','EXECUTE') AS callable")).rows[0].callable,false);
 await assert.rejects(one.query('SELECT * FROM snake_lab.ranked_review_resolution_v1'),{code:'42501'});
 await assert.rejects(ops1.list({limit:RANKED_REVIEW_CASE_MAX_LIMIT+1}),/invalid_ranked_review_case_limit/);
 await assert.rejects(ops1.resolve(randomUUID(),'needs_escalation'),/ranked_review_case_unavailable/);
 await assert.rejects(ops1.resolve(trusted.rows[0].caseId,'change_mmr'),/invalid_ranked_review_resolution/);

 const unchanged=await gameState(owner);
 const [firstResult,identicalReplay]=await Promise.all([
  ops1.resolve(trusted.rows[0].caseId,'reviewed_no_change'),ops2.resolve(trusted.rows[0].caseId,'reviewed_no_change'),
 ]);
 assert.deepEqual(identicalReplay,firstResult);
 assert.deepEqual(firstResult,{...trusted.rows[0],status:'reviewed',
  decision:'reviewed_no_change',resolvedAt:firstResult.resolvedAt});
 assert.ok(firstResult.resolvedAt>=firstResult.createdAt);
 const audit=async caseId=>(await owner.query(`
  SELECT actor::text,decision,floor(extract(epoch FROM resolved_at)*1000)::bigint::float8 AS resolved_at
  FROM snake_lab.ranked_review_resolution_v1 WHERE case_id=$1`,[caseId])).rows[0];
 const initial=await audit(firstResult.caseId);
 assert.ok(['reviewer_one','reviewer_two'].includes(initial.actor));
 assert.equal(initial.decision,firstResult.decision);
 assert.equal(initial.resolved_at,firstResult.resolvedAt);
 assert.deepEqual(await ops1.resolve(firstResult.caseId,'reviewed_no_change'),firstResult);
 await assert.rejects(ops2.resolve(firstResult.caseId,'needs_escalation'),/ranked_review_resolution_conflict/);
 assert.deepEqual(await audit(firstResult.caseId),initial);
 assert.deepEqual(await player.mine(1,first),{canSubmit:false,ticket:{
  reason:'connection',status:'reviewed',createdAt:original.ticket.createdAt,decision:'reviewed_no_change',
  resolvedAt:firstResult.resolvedAt,
 }});
 assert.deepEqual(await player.submit(1,first,'connection'),await player.mine(1,first));
 assert.deepEqual(await player.mine(2,first),{canSubmit:true,ticket:null});
 assert.deepEqual(await player.mine(3,first),{canSubmit:false,ticket:null});

 const opposite=await Promise.allSettled([
  ops1.resolve(trusted.rows[1].caseId,'needs_escalation'),ops2.resolve(trusted.rows[1].caseId,'reviewed_no_change'),
 ]);
 const winner=opposite.findIndex(x=>x.status==='fulfilled');
 assert.equal(opposite.filter(x=>x.status==='fulfilled').length,1);
 assert.match(opposite.find(x=>x.status==='rejected').reason.message,/ranked_review_resolution_conflict/);
 assert.equal((await audit(trusted.rows[1].caseId)).actor,['reviewer_one','reviewer_two'][winner]);

 // SET ROLE affects executed privileges, not the named audit login.
 await two.query('SET ROLE snake_review_operator');
 assert.deepEqual(await ops2.list(),{rows:[trusted.rows[2]]});
 const thirdDone=await ops2.resolve(trusted.rows[2].caseId,'needs_escalation');
 assert.equal(thirdDone.decision,'needs_escalation');
 assert.equal((await audit(thirdDone.caseId)).actor,'reviewer_two');
 assert.deepEqual(await ops2.list(),{rows:[]});
 assert.deepEqual(await gameState(owner),unchanged);
 assert.equal((await owner.query("SELECT count(*)::int AS n FROM snake_lab.ranked_review_ticket_v1 WHERE status='open'")).rows[0].n,3);
 assert.equal((await owner.query('SELECT count(*)::int AS n FROM snake_lab.ranked_review_resolution_v1')).rows[0].n,3);
});

test('operator adapter refuses mismatched case replies or any actor/credential fields in projections',async()=>{
 const caseId=randomUUID();
 const base={caseId,matchId:'rank_fake_review',reason:'conduct',status:'open',createdAt:1,decision:null,resolvedAt:null};
 const extras=makeRankedReviewOps({query:async()=>({rows:[{value:{rows:[{...base,actor:'moderator'}]}}]})});
 await assert.rejects(extras.list(),/ranked_review_ops_unavailable/);
 const reviewed={...base,status:'reviewed',decision:'needs_escalation',resolvedAt:2};
 const wrong=makeRankedReviewOps({query:async()=>({rows:[{value:{...reviewed,caseId:randomUUID()}}]})});
 await assert.rejects(wrong.resolve(caseId,'needs_escalation'),/ranked_review_ops_unavailable/);
 const impossible=makeRankedReviewOps({query:async()=>({rows:[{value:{...reviewed,resolvedAt:0}}]})});
 await assert.rejects(impossible.resolve(caseId,'needs_escalation'),/ranked_review_ops_unavailable/);
});
