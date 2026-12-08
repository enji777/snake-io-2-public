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
import {makeRankedBoard,rankDisplayAlias,RANKED_BOARD_MAX_OFFSET,RANKED_BOARD_MAX_PAGE} from './ranked-board.mjs';

const host='127.0.0.1';
const FIRST='winter_lab',NEXT='spring_lab';
async function reserve(){
 const server=createServer().listen(0,host);
 await once(server,'listening');
 const port=server.address().port;
 await new Promise((ok,no)=>server.close(error=>error?no(error):ok()));
 return port;
}

async function fixture(t){
 const dir=await mkdtemp(join(tmpdir(),'snake-ranked-board-'));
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
 for(const path of ['schema.sql','account-schema.sql','runtime-grants.sql','lifecycle-v1.sql','ranked-ledger-v1.sql'])await apply(path);
 for(let id=1;id<=8;id++){
  const name='Privatelogin'+id;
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
 async function duel(accounts,seasonId=FIRST,{winner=null,state='rated'}={}){
  const matchId='rank_board_fixture_'+String(++serial);
  const started=await ledger.start({matchId,seasonId,accountIds:accounts});
  assert.equal(started.state,'started');
  if(state==='started')return {matchId};
  const cause=state==='void'?'double_disconnect_void':state==='aborted'?'technical_abort':'time';
  const evidence=createHash('sha256').update(matchId).digest('hex');
  const settled=await ledger.settle(matchId,{kind:state,cause,winnerAccountId:winner},evidence);
  return {matchId,settled};
 }
 const poolOptions={host,port,user:'snake_runtime',password,database:'postgres',connectionTimeoutMillis:4000,statement_timeout:5000};
 return {owner,reader,runtime,duel,poolOptions,applyBoard:()=>apply('ranked-board-v1.sql')};
}

test('native board uses only opted-in paired season settlements: titles, ties, stable pages and real updates',async t=>{
 const {owner,reader,runtime,duel,applyBoard}=await fixture(t);
 const board=makeRankedBoard(reader);
 // Genuine pre-migration events have no trustworthy wall-clock date.
 for(let i=0;i<10;i++)await duel([1,2]);
 await assert.rejects(board.mine(1),{code:'42883'});
 await applyBoard();
 assert.deepEqual(await board.mine(1),{alias:null});
 await assert.rejects(board.mine(999),/ranked_account_required/);
 await assert.rejects(board.mine('1'),/invalid_ranked_account/);
 assert.deepEqual(await board.page(FIRST),{rows:[],nextOffset:null});

 assert.deepEqual(await board.setAlias(1,'  Арктика  '),{alias:'Арктика'});
 assert.deepEqual(await board.setAlias(2,'Alpha_7'),{alias:'Alpha_7'});
 assert.deepEqual(await board.mine(1),{alias:'Арктика'});
 await assert.rejects(board.setAlias(2,'АРКТИКА'),/ranked_alias_unavailable/);
 await assert.rejects(board.setAlias(1,'privatelogin1'),/invalid_ranked_alias/);
 await assert.rejects(board.setAlias(1,'PRIVATELOGIN4'),/ranked_alias_unavailable/);
 await assert.rejects(board.setAlias(1,'_-_'),/invalid_ranked_alias/);
 await assert.rejects(board.setAlias(1,'Snake 🐍'),/invalid_ranked_alias/);
 await assert.rejects(board.setAlias(1,'x'.repeat(25)),/invalid_ranked_alias/);
 await assert.rejects(board.setAlias(1,'Cheat<script>'),/invalid_ranked_alias/);
 await assert.rejects(reader.query('SELECT snake_lab.set_ranked_board_alias_v1(1,$1)',['long '.repeat(60)]),/invalid_ranked_alias/);
 await assert.rejects(reader.query('SELECT snake_lab.set_ranked_board_alias_v1(1,$1)',['!not an alias']),/invalid_ranked_alias/);
 assert.equal((await reader.query("SELECT has_table_privilege('snake_lab.ranked_board_alias_v1','SELECT,INSERT,UPDATE,DELETE') AS grants")).rows[0].grants,false);
 assert.equal((await reader.query("SELECT has_table_privilege('snake_lab.ranked_event_v1','SELECT,INSERT,UPDATE,DELETE') AS grants")).rows[0].grants,false);
 assert.equal((await reader.query("SELECT has_function_privilege('public','snake_lab.read_ranked_board_v1(text,integer,integer)','EXECUTE') AS callable")).rows[0].callable,false);

 const other=makeRankedBoard(await runtime());
 const competing=await Promise.allSettled([board.setAlias(3,'Crown Team'),other.setAlias(4,'CROWN TEAM')]);
 assert.equal(competing.filter(x=>x.status==='fulfilled').length,1);
 assert.match(competing.find(x=>x.status==='rejected').reason.message,/ranked_alias_unavailable/);
 // Free whichever account took the unique alias so the rest is deterministic.
 await board.setAlias(3,null);await board.setAlias(4,null);
 await board.setAlias(3,'High Crown');
 await board.setAlias(4,'Lake Team');
 await board.setAlias(7,'Nine Matches');

 let timeBefore=Date.now()-1_000;
 let top,bottom;
 for(let i=0;i<10;i++){
  const receipt=await duel([3,4],FIRST,{winner:3});
  [top,bottom]=receipt.settled.players.map(p=>p.rating+p.delta);
  await duel([5,6],FIRST,{winner:5}); // Higher rated or tied but no opt-in.
 }
 const timeAfter=Date.now()+1_000;
 for(let i=0;i<9;i++)await duel([7,8],FIRST);
 await duel([7,8],FIRST,{state:'void'});
 await duel([7,8],FIRST,{state:'aborted'});
 const incomplete=await duel([7,8],FIRST,{state:'started'});
 assert.equal(typeof incomplete.matchId,'string');
 for(let i=0;i<10;i++)await duel([1,2],NEXT,{winner:1});

 const expectedRows=[
  {place:1,displayName:'High Crown',rating:top,played:10},
  {place:2,displayName:'Alpha_7',rating:1000,played:10},
  {place:2,displayName:'Арктика',rating:1000,played:10},
  {place:4,displayName:'Lake Team',rating:bottom,played:10},
 ];
 const all=await board.page(FIRST);
 assert.deepEqual(all.rows.map(({updatedAt,...r})=>r),expectedRows);
 assert.deepEqual([all.rows[1].updatedAt,all.rows[2].updatedAt],[null,null]);
 assert.ok([all.rows[0].updatedAt,all.rows[3].updatedAt].every(value=>Number.isSafeInteger(value)&&
  value>=timeBefore&&value<=timeAfter));
 assert.equal(all.nextOffset,null);
 const nextSeason=await board.page(NEXT);
 assert.equal(nextSeason.rows[0].displayName,'Арктика');
 assert.ok(nextSeason.rows[0].rating>1000);
 assert.equal((await board.page('season_without_matches')).rows.length,0);
 const first=await board.page(FIRST,{offset:0,limit:2});
 assert.deepEqual(first,{rows:all.rows.slice(0,2),nextOffset:2});
 const second=await board.page(FIRST,{offset:first.nextOffset,limit:2});
 assert.deepEqual(second,{rows:all.rows.slice(2),nextOffset:null});
 assert.deepEqual(await board.page(FIRST,{offset:RANKED_BOARD_MAX_OFFSET}),{rows:[],nextOffset:null});
 await assert.rejects(board.page(FIRST,{offset:RANKED_BOARD_MAX_OFFSET+1}),/invalid_ranked_board_page/);
 await assert.rejects(board.page(FIRST,{limit:RANKED_BOARD_MAX_PAGE+1}),/invalid_ranked_board_page/);
 await assert.rejects(board.page('invalid season'),/invalid_ranked_board_page/);
 assert.equal(JSON.stringify(all).toLowerCase().includes('privatelogin'),false);
 assert.equal(all.rows.some(r=>Object.hasOwn(r,'balance')||Object.hasOwn(r,'accountId')),false);

 // Opt-out takes effect across live seasons, without touching balances/MMR.
 assert.deepEqual(await board.setAlias(1,null),{alias:null});
 assert.deepEqual(await board.mine(1),{alias:null});
 assert.equal((await board.page(FIRST)).rows.some(r=>r.displayName==='Арктика'),false);
 assert.equal((await board.page(NEXT)).rows.some(r=>r.displayName==='Арктика'),false);
 const balances=(await owner.query('SELECT balance FROM snake_lab.players ORDER BY id')).rows.map(r=>r.balance);
 assert.deepEqual(balances,[101,102,103,104,105,106,107,108]);

 // A subsequent registration can take the name without changing auth;
 // the older player's saved alias is no longer published in either season.
 await owner.query('INSERT INTO snake_lab.players(id,balance) VALUES(9,109)');
 await owner.query(`INSERT INTO snake_lab.account_profile(id,name,name_key,salt,verifier,created_at)
  VALUES(9,'Alpha_7','alpha_7',repeat('a',32),repeat('b',128),1)`);
 assert.deepEqual(await board.mine(2),{alias:'Alpha_7'});
 assert.equal((await board.page(FIRST)).rows.some(r=>r.displayName==='Alpha_7'),false);
 assert.equal((await board.page(NEXT)).rows.some(r=>r.displayName==='Alpha_7'),false);
 await board.setAlias(2,'New Alpha');
 assert.equal((await board.page(FIRST)).rows.some(r=>r.displayName==='New Alpha'),true);
});

test('server board adapter rejects unsafe projection shapes without trusting extra database fields',async()=>{
 const base={place:1,displayName:'Safe Alias',rating:1000,played:10,updatedAt:null};
 assert.equal(rankDisplayAlias('  Árctica  '),'Árctica');
 assert.equal(rankDisplayAlias(null),null);
 for(const rows of [[{...base,accountId:7}], [{...base,played:9}], [{...base,updatedAt:'2026-01-01'}],
  [{...base,displayName:'<script>'}], [base,{...base,displayName:'Another Alias',place:2}]]){
  const mock=makeRankedBoard({query:async(sql,params)=>{
   assert.match(sql,/^SELECT snake_lab\.read_ranked_board_v1/);assert.deepEqual(params,[FIRST,0,10]);
   return {rows:[{value:{rows,nextOffset:null}}]};
  }});
  await assert.rejects(mock.page(FIRST),/ranked_board_unavailable/);
 }
});

test('native PostgreSQL standings activate only after ten results and explicit signed public alias, withdraw hides row',async t=>{
 const {owner,reader,duel,poolOptions,applyBoard}=await fixture(t);
 const {Pool}=await import('pg');
 const {makePostgresAccounts}=await import('./postgres-accounts.mjs');
 const {makeUnifiedServer}=await import('../../server.mjs');
 await applyBoard();
 const board=makeRankedBoard(reader);
 const authSecret=randomBytes(32).toString('hex');
 await owner.query('INSERT INTO snake_lab.login_session(digest,account_id,expires_at) VALUES($1,1,$2)',
  [createHash('sha256').update(authSecret).digest('hex'),Date.now()+60_000]);
 const faults=[],accounts=makePostgresAccounts(new Pool({...poolOptions,max:5}),{onError(error){faults.push(error.message);}});
 const app=makeUnifiedServer({accounts,localRanked:true,rankedReadProfile:()=>null,rankedStart:()=>null,rankedBoard:{...board,seasonId:FIRST}});
 try{
  const ready=once(app,'listening');app.listen(0,host);await ready;
  const origin='http://'+host+':'+app.address().port;
  const call=async(path,{signed=false,body,expected=200}={})=>{
   const headers=signed?{Cookie:'snake_session='+authSecret,'X-Snake-Account-Id':'1'}:{};
   if(body!==undefined)Object.assign(headers,{Origin:origin,'Content-Type':'application/json'});
   const response=await fetch(origin+'/ranked/board'+path,{method:body===undefined?'GET':'POST',
    headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(6000)});
   assert.equal(response.status,expected);return response.json();
  };
  assert.match(await (await fetch(origin)).text(),/id="ranked-board"/);
  for(let i=0;i<9;i++)await duel([1,2],FIRST);
  assert.deepEqual((await call('/alias',{signed:true,body:{displayName:'Тихий снег'}})).self,
   {accountId:1,displayName:'Тихий снег'});
  assert.deepEqual((await call('')).rows,[]);
  await duel([1,2],FIRST);
  const guest=await call('');
  assert.deepEqual(guest.rows.map(({updatedAt,...r})=>r),[{place:1,displayName:'Тихий снег',rating:1000,played:10}]);
  assert.ok(Number.isSafeInteger(guest.rows[0].updatedAt));assert.equal(guest.self,null);
  assert.equal(JSON.stringify(guest).toLowerCase().includes('privatelogin'),false);
  assert.equal((await call('/alias',{signed:true,body:{displayName:''}})).self.displayName,null);
  assert.deepEqual((await call('')).rows,[]);
  assert.equal((await owner.query('SELECT count(*)::int AS n FROM snake_lab.ranked_event_v1')).rows[0].n,20);
  assert.deepEqual(faults,[]);
 }finally{await app.stop();}
});
