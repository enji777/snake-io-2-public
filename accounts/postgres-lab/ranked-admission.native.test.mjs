import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import EmbeddedPostgres from 'embedded-postgres';
import {Client} from 'pg';
import {canonicalFinal,DAILY_REWARD_POLICY} from '../match-final.mjs';
import {canonicalStart} from '../match-lifecycle.mjs';
import {makeRankedAdmission} from './ranked-admission.mjs';

const host='127.0.0.1';
async function reserve(){
 const server=createServer().listen(0,host);
 await once(server,'listening');
 const port=server.address().port;
 await new Promise((ok,no)=>server.close(error=>error?no(error):ok()));
 return port;
}

async function fixture(t){
 const dir=await mkdtemp(join(tmpdir(),'snake-ranked-admit-'));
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
 for(const path of ['schema.sql','account-schema.sql','runtime-grants.sql','lifecycle-v1.sql',
  'ranked-ledger-v1.sql','ranked-admission-v1.sql']){
  await owner.query(await readFile(new URL(path,import.meta.url),'utf8'));
 }
 for(let id=1;id<=4;id++){
  const name='SyntheticAdmission'+id;
  await owner.query('INSERT INTO snake_lab.players(id,balance) VALUES($1,100)',[id]);
  await owner.query(`INSERT INTO snake_lab.account_profile(id,name,name_key,salt,verifier,created_at)
    VALUES($1,$2,lower($2),repeat('a',32),repeat('b',128),1)`,[id,name]);
 }
 const poolOptions={host,port,user:'snake_runtime',password,database:'postgres',connectionTimeoutMillis:4000,statement_timeout:5000};
 async function runtime(){
  const c=new Client(poolOptions);
  clients.push(c);await c.connect();return c;
 }
 const authority=await runtime(),reader=await runtime(),epoch=randomUUID();
 await authority.query('SELECT snake_lab.claim_match_authority_v1($1)',[epoch]);
 const descriptor=(accounts,overrides={})=>{
  const id=randomUUID();
  const roster=accounts.map((account,i)=>({seat:'fixture-seat-'+i,account}));
  return {matchId:id,owner:epoch,room:'QR2345',round:1,arena:'night',seed:123,
    rulesVersion:'online-rules-v1',policy:DAILY_REWARD_POLICY,roster,...overrides};
 };
 function finish(start){
  return canonicalFinal({matchId:start.matchId,arena:start.arena,cause:'time',rewardPolicy:DAILY_REWARD_POLICY,
    finishedAt:Date.UTC(2026,0,1,1),
    ranking:start.roster.map(({seat},i)=>({id:seat,nick:'Synthetic'+i,score:10-i,rank:i+1})),
    awards:start.roster.filter(({account})=>account!==null).map(({account,seat})=>({userId:account,seat,coins:10})),
  });
 }
 async function ordinary({accounts=[1,2],rulesVersion,mode,bot=false,startBot=false,stage='settled'}={}){
  const start=descriptor(accounts,rulesVersion?{rulesVersion}:{});
  const canonical=canonicalStart(start);
  const extended=mode||startBot?JSON.stringify({...JSON.parse(canonical),...(mode?{mode}:{}),
    ...(startBot?{roster:start.roster.map((seat,i)=>i===1?{...seat,bot:true}:seat)}:{})}):canonical;
  await authority.query('SELECT snake_lab.begin_timed_match_v1($1,$2,$3)',[epoch,start.matchId,extended]);
  if(stage==='started')return start.matchId;
  if(stage==='aborted'){
   await authority.query('SELECT snake_lab.abort_timed_start_v1($1,$2)',[epoch,start.matchId]);
   return start.matchId;
  }
  let payload=finish(start);
  if(bot){
   const f=JSON.parse(payload);
   f.ranking[1].bot=true;
   payload=JSON.stringify(f);
  }
  await authority.query('SELECT snake_lab.finalize_timed_match_v1($1,$2,$3)',[epoch,start.matchId,payload]);
  if(stage==='settled')await owner.query('SELECT snake_lab.settle_match($1)',[start.matchId]);
  return start.matchId;
 }
 async function legacy(){
  const start=descriptor([1,2]);
  await authority.query('SELECT snake_lab.record_match($1,$2)',[start.matchId,finish(start)]);
  await owner.query('SELECT snake_lab.settle_match($1)',[start.matchId]);
 }
 return {owner,reader,authority,epoch,poolOptions,runtime,ordinary,legacy};
}

const status=(accountId,eligiblePriorMatches=0,rating=1000,revision=0)=>
 ({accountId,rating,revision,eligiblePriorMatches,allowed:eligiblePriorMatches===10});

test('native read-only admission counts capped durable ordinary all-account finishes, not ambiguous or unsettled outcomes',async t=>{
 const {owner,reader,ordinary,legacy}=await fixture(t);
 const admission=makeRankedAdmission(reader);
 assert.deepEqual(await admission.read(1),status(1));
 await assert.rejects(admission.read(999),/ranked_account_required/);
 await assert.rejects(admission.read('1'),/invalid_ranked_account/);
 assert.equal((await reader.query("SELECT has_table_privilege('snake_lab.ranked_rating_v1','SELECT,INSERT,UPDATE,DELETE') AS grants")).rows[0].grants,false);
 assert.equal((await reader.query("SELECT has_table_privilege('snake_lab.match_lifecycle_member_v1','SELECT') AS grants")).rows[0].grants,false);
 assert.equal((await reader.query("SELECT has_function_privilege('public','snake_lab.read_ranked_admission_v1(bigint)','EXECUTE') AS callable")).rows[0].callable,false);

 // Eight real qualifying v1 lifecycle + receipt + outcome records.
 for(let i=0;i<8;i++)await ordinary();
 assert.deepEqual(await admission.read(1),status(1,8));
 assert.deepEqual(await admission.read(2),status(2,8));
 assert.deepEqual(await admission.read(3),status(3));
 const capped=(await owner.query("SELECT count(*)::integer AS n FROM snake_lab.match_outcome WHERE player_id=1 AND reason='daily_cap'")).rows[0].n;
 assert.equal(capped,3);

 await ordinary({accounts:[1]});
 await ordinary({accounts:[1,null]});
 await ordinary({accounts:[1,2,null]});
 await ordinary({rulesVersion:'unknown-rules-v1'});
 await ordinary({mode:'quick'});
 await ordinary({mode:'training'});
 await ordinary({mode:'sandbox'});
 await ordinary({bot:true});
 await ordinary({startBot:true});
 await ordinary({stage:'aborted'});
 await ordinary({stage:'started'});
 const pending=await ordinary({stage:'final'});
 await legacy();
 assert.deepEqual(await admission.read(1),status(1,8));

 // A schema-owner-only malformed historical payload must not count or
 // break the view even though its receipt and outcome were once settled.
 const corrupted=await ordinary();
 await owner.query("UPDATE snake_lab.match_lifecycle_v1 SET start_payload='not valid json' WHERE match_id=$1",[corrupted]);
 assert.deepEqual(await admission.read(1),status(1,8));

 await owner.query('SELECT snake_lab.settle_match($1)',[pending]);
 assert.deepEqual(await admission.read(1),status(1,9));
 const tenth=await ordinary({accounts:[1,3]});
 assert.deepEqual(await admission.read(1),status(1,10));
 assert.deepEqual(await admission.read(2),status(2,9));
 assert.deepEqual(await admission.read(3),status(3,1));
 await ordinary({accounts:[1,3]});
 await ordinary({accounts:[1,3]});
 await reader.query('BEGIN READ ONLY');
 try{
  assert.deepEqual(await admission.read(1),status(1,10));
  assert.deepEqual(await admission.read(3),status(3,3));
 }finally{await reader.query('ROLLBACK');}
 assert.equal((await owner.query('SELECT count(*)::int AS n FROM snake_lab.ranked_rating_v1')).rows[0].n,0);
 await owner.query('INSERT INTO snake_lab.ranked_rating_v1(account_id,rating,revision) VALUES(1,1048,4)');
 assert.deepEqual(await admission.read(1),status(1,10,1048,4));
 assert.deepEqual(await admission.read(4),status(4));
 // A deliberately inconsistent outcome cannot supply evidence for either
 // player. Verify on an account below the threshold so it is observable.
 await owner.query('DELETE FROM snake_lab.match_outcome WHERE match_id=$1 AND player_id=1',[tenth]);
 assert.deepEqual(await admission.read(3),status(3,2));
});

test('server adapter refuses malformed or foreign database projections',async()=>{
 for(const bad of [{...status(2),accountId:3},{...status(2),allowed:true},{...status(2),eligiblePriorMatches:11},
  {...status(2),rating:'1000'},{...status(2),revision:-1},{...status(2),stake:5}]){
  const adapter=makeRankedAdmission({query:async(sql,parameters)=>{
   assert.match(sql,/^SELECT snake_lab\.read_ranked_admission_v1/);
   assert.deepEqual(parameters,[2]);
   return {rows:[{value:bad}]};
  }});
  await assert.rejects(adapter.read(2),/ranked_admission_unavailable/);
 }
});

test('owned native PostgreSQL HTTP lobby qualifies two real session accounts, then starts and settles one internal duel',async t=>{
 const {owner,reader,authority,epoch,poolOptions,ordinary}=await fixture(t);
 const {createHash}=await import('node:crypto');
 const {Pool}=await import('pg');
 const {makePostgresAccounts}=await import('./postgres-accounts.mjs');
 const {makeRankedLedger}=await import('./ranked-ledger.mjs');
 const {makeRankedLocalCoordinator}=await import('../../online/ranked-local-coordinator.mjs');
 const {makeUnifiedServer}=await import('../../server.mjs');
 const profiles=makeRankedAdmission(reader),ledger=makeRankedLedger(authority,epoch);
 const actors=[];
 for(const id of [1,2,3]){
  const token=randomBytes(32).toString('hex');
  await owner.query('INSERT INTO snake_lab.login_session(digest,account_id,expires_at) VALUES($1,$2,$3)',
   [createHash('sha256').update(token).digest('hex'),id,Date.now()+60_000]);
  actors.push({id,cookie:'snake_session='+token});
 }
 const [a,b]=actors;
 for(let i=0;i<9;i++)await ordinary();
 for(const actor of [a,b])assert.deepEqual(await profiles.read(actor.id),status(actor.id,9));
 const pool=new Pool({...poolOptions,max:5});
 const faults=[];
 const accounts=makePostgresAccounts(pool,{onError(error){faults.push(error.message);}});
 let game=null,started=0,held=null,clock=1100;
 const app=makeUnifiedServer({accounts,localRanked:true,rankedNow:()=>clock,rankedReadProfile:identity=>profiles.read(identity.id),
  async rankedStart(handoff,{queue,identities}){
   started++;held=handoff.proposalId;
   assert.deepEqual(identities.map(x=>x.accountId),[1,2]);
   game=makeRankedLocalCoordinator({queue,ledger,seasonId:'synthetic-admission',now:()=>clock,makeSeed:()=>819});
   return game.start(handoff,['LabOne','LabTwo']);
  }});
 try{
 const ready=once(app,'listening');app.listen(0,host);await ready;
 const origin='http://'+host+':'+app.address().port;
 const call=async(path,actor=null,body,expected=200)=>{
  const headers={...(actor?{Cookie:actor.cookie}:{})};
  if(body!==undefined)Object.assign(headers,{Origin:origin,'Content-Type':'application/json','X-Snake-Account-Id':String(actor.id)});
  const res=await fetch(origin+'/ranked/'+path,{method:body===undefined?'GET':'POST',
   headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(6000)});
  assert.equal(res.status,expected);
  return res.json();
 };
 assert.match(await (await fetch(origin)).text(),/id="ranked-lobby"/);
 assert.equal((await call('status')).state,'guest');
 assert.equal((await call('status',a)).completed,9);
 assert.equal((await call('enqueue',a,{},403)).error,'ranked_ineligible');
 await ordinary();
 assert.equal((await call('status',a)).completed,10);
 assert.equal((await call('status',b)).rating,1000);
 assert.equal((await call('enqueue',a,{})).state,'searching');
 const offered=await call('enqueue',b,{});
 const id=offered.proposalId;
 assert.equal(offered.state,'ready_check');
 assert.equal((await call('ready',a,{proposalId:id})).ready,true);
 assert.equal(started,0);
 assert.equal((await call('ready',b,{proposalId:id})).state,'running');
 assert.equal(held,id);assert.equal(started,1);
 assert.equal((await call('ready',b,{proposalId:id})).state,'running');
 assert.equal(started,1);
 const wallets=()=>owner.query('SELECT id::int,balance FROM snake_lab.players ORDER BY id').then(q=>q.rows);
 const before=await wallets();
 for(let i=0;i<1575&&game.view(id).state==='running';i++){clock+=40;game.tick(id,clock);}
 assert.equal(game.view(id).state,'needs_settlement');
 const written=await game.settle(id);
 assert.equal(written.state,'confirmed');
 assert.equal(written.receipt.players.reduce((sum,p)=>sum+p.delta,0),0);
 assert.equal((await call('status',a)).rating,1000+written.receipt.players[0].delta);
 assert.equal((await call('status',b)).rating,1000+written.receipt.players[1].delta);
 assert.deepEqual(await wallets(),before);
 assert.equal((await owner.query('SELECT count(*)::int AS n FROM snake_lab.ranked_event_v1')).rows[0].n,2);
 assert.deepEqual(faults,[]);
 }finally{await app.stop();}
});

test('two real PostgreSQL sessions steer through the ranked SSE runtime, and one confirmed leave settles MMR',async t=>{
 const {owner,reader,authority,epoch,poolOptions,ordinary}=await fixture(t);
 const {createHash}=await import('node:crypto');
 const {Pool}=await import('pg');
 const {makePostgresAccounts}=await import('./postgres-accounts.mjs');
 const {makeRankedLedger}=await import('./ranked-ledger.mjs');
 const {makeRankedPlayRuntime}=await import('../../online/ranked-play-runtime.mjs');
 const {makeUnifiedServer}=await import('../../server.mjs');
 const profiles=makeRankedAdmission(reader),ledger=makeRankedLedger(authority,epoch);
 for(let i=0;i<10;i++)await ordinary();
 const actors=[];
 for(const id of [1,2]){
  const secret=randomBytes(32).toString('hex');
  await owner.query('INSERT INTO snake_lab.login_session(digest,account_id,expires_at) VALUES($1,$2,$3)',
   [createHash('sha256').update(secret).digest('hex'),id,Date.now()+60_000]);
  actors.push({id,cookie:'snake_session='+secret});
 }
 const [a,b]=actors;
 const pool=new Pool({...poolOptions,max:5});
 const faults=[],accounts=makePostgresAccounts(pool,{onError(error){faults.push(error.message);}});
 const rankedPlayRuntime=makeRankedPlayRuntime({ledger,seasonId:'synthetic-play',makeSeed:()=>819});
 const app=makeUnifiedServer({accounts,localRanked:true,rankedPlayRuntime,rankedReadProfile:identity=>profiles.read(identity.id)});
 const abort=new AbortController();
 try{
  const ready=once(app,'listening');app.listen(0,host);await ready;
  const origin='http://'+host+':'+app.address().port;
  const call=async(path,actor,body,expected=200)=>{
   const headers={Cookie:actor.cookie};
   if(body!==undefined)Object.assign(headers,{Origin:origin,'Content-Type':'application/json','X-Snake-Account-Id':String(actor.id)});
   const res=await fetch(origin+'/ranked/'+path,{method:body===undefined?'GET':'POST',
    headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(6000)});
   assert.equal(res.status,expected,path);
   return res.json();
  };
  async function watch(actor){
   const response=await fetch(origin+'/ranked/live',{headers:{Cookie:actor.cookie},
    signal:AbortSignal.any([abort.signal,AbortSignal.timeout(12000)])});
   assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/^text\/event-stream/);
   const reader=response.body.getReader(),decoder=new TextDecoder();
   let data='';
   return async predicate=>{
    for(;;){
     const n=data.indexOf('\n\n');
     if(n>=0){
      const packet=data.slice(0,n);data=data.slice(n+2);
      if(!packet.startsWith('event: state\ndata: '))continue;
      const frame=JSON.parse(packet.slice('event: state\ndata: '.length));
      assert.equal(frame.accountId,actor.id);
      if(predicate(frame))return frame;
     }else{
      const {done,value}=await reader.read();assert.equal(done,false);
      data+=decoder.decode(value,{stream:true});
     }
    }
   };
  }
  assert.equal((await call('enqueue',a,{})).state,'searching');
  const offered=await call('enqueue',b,{});
  assert.equal(offered.state,'ready_check');
  assert.equal((await call('ready',a,{proposalId:offered.proposalId})).ready,true);
  assert.equal((await call('ready',b,{proposalId:offered.proposalId})).state,'running');
  const [watchA,watchB]=await Promise.all(actors.map(watch));
  const [fa,fb]=await Promise.all([watchA(f=>f.snapshot?.phase==='active'),watchB(f=>f.snapshot?.phase==='active')]);
  assert.equal(fa.matchId,fb.matchId);assert.notEqual(fa.seatId,fb.seatId);
  assert.equal(fa.snapshot.players.length,2);
  assert.equal((await call('input',a,{matchId:fa.matchId,seq:1,angle:Math.PI})).ok,true);
  const ack=await watchB(f=>f.snapshot?.players?.find(p=>p.id===fa.seatId)?.ack>=1);
  assert.ok(ack.snapshot.tick>=fa.snapshot.tick);
  assert.equal((await call('leave',a,{matchId:fa.matchId})).ok,true);
  const [left,winner]=await Promise.all([watchA(f=>f.state==='confirmed'),watchB(f=>f.state==='confirmed')]);
  assert.equal(left.matchId,winner.matchId);
  assert.equal(left.result.outcome,'loss');assert.equal(winner.result.outcome,'win');
  assert.equal(left.result.cause,'forfeit_leave');assert.equal(winner.result.cause,left.result.cause);
  assert.equal(left.result.delta,-12);assert.equal(winner.result.delta,12);
  assert.equal((await call('status',a)).rating,988);assert.equal((await call('status',b)).rating,1012);
  const result=(await ledger.read(fa.matchId));
  assert.equal(result.state,'rated');assert.equal(result.winnerAccountId,b.id);
  assert.equal((await owner.query('SELECT count(*)::int AS n FROM snake_lab.ranked_event_v1')).rows[0].n,2);
  assert.deepEqual(faults,[]);
 }finally{abort.abort();await app.stop();}
});
