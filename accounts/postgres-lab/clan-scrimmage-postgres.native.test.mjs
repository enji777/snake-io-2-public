import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer as reserve} from 'node:net';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import {Pool} from 'pg';
import {openLocalPostgresClanAccounts} from './postgres-accounts.mjs';
import {assertPostgresClanScrimmageSchema,postgresClanScrimmageView,mutatePostgresClanScrimmage} from './clan-scrimmage-postgres.mjs';

const baseFiles=['schema.sql','account-schema.sql','runtime-grants.sql','lifecycle-v1.sql',
 'password-kdf-v1.sql','session-epoch-v1.sql','account-economy-fence-v1.sql',
 'clans-v1.sql','clans-runtime-grants-v1.sql'];
const source=name=>readFile(new URL('./'+name,import.meta.url),'utf8');

async function availablePort(){
 const listener=reserve();listener.listen(0,'127.0.0.1');await once(listener,'listening');
 const port=listener.address().port;
 await new Promise((ok,no)=>listener.close(e=>e?no(e):ok()));return port;
}
async function fixture(t){
 const directory=await mkdtemp(join(tmpdir(),'snake-pg-scrimmage-'));
 const port=await availablePort(),password=randomBytes(24).toString('hex');
 const instance=new EmbeddedPostgres({databaseDir:join(directory,'db'),user:'snakeqa',password:randomBytes(24).toString('hex'),
  port,persistent:true,authMethod:'scram-sha-256',initdbFlags:['--locale=C','--encoding=UTF8'],
  postgresFlags:['-c','listen_addresses=127.0.0.1','-c','unix_socket_directories=',
   '-c','fsync=on','-c','synchronous_commit=on'],onLog(){},onError(){}});
 let started=false,owner;
 t.after(async()=>{
  try{try{await owner?.end();}finally{if(started)await instance.stop();}}
  finally{await rm(directory,{recursive:true,force:true});}
 });
 await instance.initialise();await instance.start();started=true;
 const ownerConnect=async()=>{owner=instance.getPgClient('postgres','127.0.0.1');
  await owner.connect();await owner.query("SET statement_timeout='5s'");};
 await ownerConnect();
 // This fixture role password is ephemeral generated hexadecimal, never logged.
 await owner.query("CREATE ROLE snake_runtime LOGIN NOINHERIT PASSWORD '"+password+"'");
 for(const path of baseFiles)await owner.query(await source(path));
 return {owner:()=>owner,
  pool:()=>new Pool({host:'127.0.0.1',port,user:'snake_runtime',password,database:'postgres',max:5,
   statement_timeout:5000,connectionTimeoutMillis:4000}),
  async restart(){await owner.end();owner=null;await instance.stop();started=false;await instance.start();
   started=true;await ownerConnect();}
 };
}

async function transaction(pool,work,readOnly=false){
 const c=await pool.connect();let destroy;
 try{
  await c.query(readOnly?'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY':'BEGIN');
  const result=await work(c);await c.query('COMMIT');return result;
 }catch(error){
  try{await c.query('ROLLBACK');}catch(e){destroy=e;}
  throw error;
 }finally{c.release(destroy);}
}
async function serve(pool,now){
 const accounts=await openLocalPostgresClanAccounts(pool,{clansEnabled:true,now});
 const server=createServer(async(req,res)=>{
  if(!await accounts.handle(req,res)){res.writeHead(404);res.end();}
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const root='http://127.0.0.1:'+server.address().port;
 const call=async(path,{body,actor}={})=>{
  const response=await fetch(root+'/api/account/'+path,{method:body===undefined?'GET':'POST',
   signal:AbortSignal.timeout(6000),
   headers:{origin:root,...(actor?{cookie:actor.cookie,'X-Snake-Account-Id':actor.id}:{}),
    ...(body===undefined?{}:{'content-type':'application/json'})},
   body:body===undefined?undefined:JSON.stringify(body)});
  return {status:response.status,row:await response.json(),cookie:response.headers.getSetCookie()?.[0]?.split(';')[0]};
 };
 return {call,close:async()=>{await new Promise(ok=>server.close(ok));await accounts.close();}};
}
async function register(call,name){
 const response=await call('register',{body:{username:name,password:'synthetic-scrimmage-lab-pass'}});
 assert.equal(response.status,201,response.row.error);
 return {name,id:String(response.row.id),cookie:response.cookie};
}
async function post(call,actor,path,body,status=200){
 const response=await call('clan'+path,{actor,body});
 assert.equal(response.status,status,response.row.error);
 return response.row;
}
async function link(call,leader,member){
 await post(call,leader,'/invite',{username:member.name});
 const {row:{invites}}=await call('clan',{actor:member});
 assert.equal(invites.length,1);
 return post(call,member,'/accept',{id:invites[0].id});
}

test('PG local 2v2 holds are scoped, revalidate real clan edits and persist an unchanged ready lineup', {timeout:30000},async t=>{
 const env=await fixture(t);let now=Date.now();
 let p=env.pool();
 try{
  await assert.rejects(assertPostgresClanScrimmageSchema(p),/postgres_clan_scrimmage_schema_not_ready/);
  await env.owner().query(await source('clan-scrimmage-v1.sql'));
  await assert.rejects(assertPostgresClanScrimmageSchema(p),/postgres_clan_scrimmage_schema_not_ready/);
  await env.owner().query(await source('clan-scrimmage-runtime-grants-v1.sql'));
  await assertPostgresClanScrimmageSchema(p);
 }finally{await p.end();}
 p=env.pool();
 const read=actor=>transaction(p,c=>postgresClanScrimmageView(c,actor.id,now),true);
 const mutate=(actor,action,data)=>transaction(p,c=>mutatePostgresClanScrimmage(c,action,actor.id,now,data));
 const error=(status,code)=>e=>e.status===status&&e.message===code;
 const unavailable=error(409,'clan_challenge_unavailable');
 const client=await serve(env.pool(),()=>now);
 let a,b,ap,bp,x,accepted;
 try{
  [a,b,ap,bp,x]=await Promise.all(['BlueLead','RedLead','BluePlayer','RedPlayer','OtherLead'].map(n=>register(client.call,n)));
  for(const [lead,name,tag] of [[a,'Blue Clan','BLUE'],[b,'Red Clan','RED'],[x,'Other Clan','OTHER']])
   await post(client.call,lead,'',{name,tag},201);
  await link(client.call,a,ap);await link(client.call,b,bp);
  const propose=()=>mutate(a,'create',{opponentTag:'red',first:a.name,second:ap.name});
  const accept=(actor,id,first=b.name,second=bp.name)=>mutate(actor,'accept',{id,first,second});

  // Independent PostgreSQL connections: exactly one competing proposal owns
  // both holds, with no transient half-open reservation after commit.
  const concurrent=await Promise.allSettled([propose(),propose()]);
  assert.equal(concurrent.filter(x=>x.status==='fulfilled').length,1);
  assert.ok(unavailable(concurrent.find(x=>x.status==='rejected').reason));
  let id=concurrent.find(x=>x.status==='fulfilled').value.challenge.id;
  assert.equal((await read(x)).challenge,null);
  assert.equal((await read(ap)).clan.role,'member');
  assert.equal((await read(ap)).challenge.id,id);
  await assert.rejects(accept(x,id,x.name,a.name),unavailable);
  await assert.rejects(accept(bp,id),error(403,'clan_owner_required'));
  await assert.rejects(accept(a,id,a.name,ap.name),unavailable);

  // Rejoin with a deliberately held clock, so joined_at alone cannot detect
  // the change. The nonce keeps the original proposal from reviving.
  const before=(await env.owner().query(
   'SELECT joined_at,membership_nonce FROM snake_lab.clan_member_v1 WHERE account_id=$1',[ap.id])).rows[0];
  await post(client.call,a,'/remove',{tag:'BLUE',username:ap.name});
  await link(client.call,a,ap);
  const after=(await env.owner().query(
   'SELECT joined_at,membership_nonce FROM snake_lab.clan_member_v1 WHERE account_id=$1',[ap.id])).rows[0];
  assert.equal(before.joined_at,after.joined_at);
  assert.notEqual(before.membership_nonce,after.membership_nonce);
  await assert.rejects(accept(b,id),unavailable);
  assert.equal((await mutate(b,'cancel',{id})).challenge,null);

  // Transfer after proposing: the previous leader is not allowed, and a
  // newly elected leader cannot consent using the original pinned owner.
  id=(await propose()).challenge.id;
  await post(client.call,b,'/transfer',{tag:'RED',username:bp.name});
  await assert.rejects(accept(b,id),error(403,'clan_owner_required'));
  await assert.rejects(accept(bp,id),unavailable);
  assert.equal((await mutate(bp,'cancel',{id})).challenge,null);
  await post(client.call,bp,'/transfer',{tag:'RED',username:b.name});

  id=(await propose()).challenge.id;
  const [first,retry]=await Promise.all([accept(b,id),accept(b,id)]);
  assert.deepEqual(first,retry);
  assert.equal(first.challenge.state,'ready');
  assert.deepEqual(first.challenge.ownRoster,[b.name,bp.name]);
  assert.deepEqual(first.challenge.opponentRoster,[a.name,ap.name]);
  await assert.rejects(accept(b,id,bp.name,b.name),unavailable);
  await post(client.call,a,'/remove',{tag:'BLUE',username:ap.name});
  const frozen=await read(a);
  assert.deepEqual(frozen.challenge.ownRoster,[a.name,ap.name]);
  assert.deepEqual(frozen.roster,[{name:a.name}]);
  assert.equal((await read(ap)).challenge,null);
  accepted=frozen.challenge;
  assert.equal((await client.call('me',{actor:a})).row.balance,100);
  assert.deepEqual((await client.call('history',{actor:b})).row,{matches:[],nextCursor:null});
 }finally{await client.close();await p.end();}
 await env.restart();
 p=env.pool();
 try{
  await assertPostgresClanScrimmageSchema(p);
  assert.deepEqual((await read(a)).challenge,accepted);
  now=accepted.expiresAt;
  assert.equal((await read(a)).challenge,null);
  // Expiry releases both slots atomically when the next feasible offer is made.
  const active=await env.owner().query('SELECT count(*)::int AS n FROM snake_lab.clan_scrimmage_hold_v1');
  assert.equal(active.rows[0].n,2,'expiry is presentation-only before the next write');
  await assert.rejects(mutate(a,'create',{opponentTag:'RED',first:a.name,second:ap.name}),unavailable);
  const app=await serve(env.pool(),()=>now);
  try{await link(app.call,a,ap);}finally{await app.close();}
  const replacement=await mutate(a,'create',{opponentTag:'red',first:a.name,second:ap.name});
  assert.equal(replacement.challenge.state,'pending');
  assert.notEqual(replacement.challenge.id,accepted.id);
  const count=await env.owner().query('SELECT count(*)::int AS n FROM snake_lab.clan_scrimmage_hold_v1');
  assert.equal(count.rows[0].n,2);
 }finally{await p.end();}
});

test('owned native PostgreSQL unified profile exposes the same 2v2 flags, challenge and exact roster', {timeout:30000}, async t=>{
 const env=await fixture(t);
 const {makeUnifiedServer}=await import('../../server.mjs');
 for(const name of ['clan-scrimmage-v1.sql','clan-scrimmage-runtime-grants-v1.sql'])await env.owner().query(await source(name));
 const accounts=await openLocalPostgresClanAccounts(env.pool(),{clansEnabled:true,clanScrimmageEnabled:true});
 let app;
 try{
  assert.throws(()=>makeUnifiedServer({accounts,localClans:true}),/clan_challenges_require_verified_local_clans/);
  app=makeUnifiedServer({accounts,localClans:true,localClanScrimmage:true});
  const ready=once(app,'listening');app.listen(0,'127.0.0.1');await ready;
  const root='http://127.0.0.1:'+app.address().port;
  const call=async(path,{body,actor}={})=>{
   const response=await fetch(root+'/api/account/'+path,{method:body===undefined?'GET':'POST',
    signal:AbortSignal.timeout(6000),
    headers:{origin:root,...(actor?{cookie:actor.cookie,'X-Snake-Account-Id':actor.id}:{}),
     ...(body===undefined?{}:{'content-type':'application/json'})},
    body:body===undefined?undefined:JSON.stringify(body)});
   return {status:response.status,row:await response.json(),cookie:response.headers.getSetCookie()?.[0]?.split(';')[0]};
  };
  assert.match(await (await fetch(root+'/profile')).text(),/id="clan-scrimmage"/);
  const a=await register(call,'NativeChiefOne'),b=await register(call,'NativeMateOne'),
   c=await register(call,'NativeChiefTwo'),d=await register(call,'NativeMateTwo'),e=await register(call,'NativeStranger');
  await post(call,a,'',{name:'Native North',tag:'NN'},201);
  await post(call,c,'',{name:'Native South',tag:'SS'},201);
  await link(call,a,b);await link(call,c,d);
  const proposed=await post(call,a,'/challenges',{opponentTag:'SS',first:a.name,second:b.name},201);
  const id=proposed.challenge.id;
  assert.equal((await call('clan/challenges',{actor:e})).row.challenge,null);
  assert.equal((await call('clan/challenges/accept',{actor:d,body:{id,first:c.name,second:d.name}})).status,403);
  const readyView=await post(call,c,'/challenges/accept',{id,first:c.name,second:d.name});
  assert.equal(readyView.challenge.state,'ready');
  assert.deepEqual(readyView.challenge.ownRoster,[c.name,d.name]);
  assert.deepEqual(readyView.challenge.opponentRoster,[a.name,b.name]);
  const firstView=(await call('clan/challenges',{actor:a})).row.challenge;
  assert.equal(firstView.id,id);
  assert.deepEqual(firstView.ownRoster,readyView.challenge.opponentRoster);
  assert.deepEqual(firstView.opponentRoster,readyView.challenge.ownRoster);
  for(const actor of [a,b,c,d,e]){
   const {row:profile}=await call('me',{actor});
   assert.equal(profile.balance,100);assert.deepEqual(profile.recentMatches,[]);
  }
 }finally{if(app)await app.stop();else await accounts.close();}
});
