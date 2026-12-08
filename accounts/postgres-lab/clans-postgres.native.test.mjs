import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {access,mkdtemp,readFile,rm} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createServer as reserve} from 'node:net';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import EmbeddedPostgres from 'embedded-postgres';
import {Pool} from 'pg';
import {makePostgresAccounts,openDurablePostgresAccounts,openLocalPostgresClanAccounts} from './postgres-accounts.mjs';
import {isLocalPostgresClanAdapter} from './clans-capability.mjs';

const baseFiles=['schema.sql','account-schema.sql','runtime-grants.sql','lifecycle-v1.sql',
 'password-kdf-v1.sql','session-epoch-v1.sql','account-economy-fence-v1.sql'];
const runTool=promisify(execFile);
const sql=name=>readFile(new URL('./'+name,import.meta.url),'utf8');

async function availablePort(){
 const listener=reserve();listener.listen(0,'127.0.0.1');await once(listener,'listening');
 const port=listener.address().port;
 await new Promise((ok,no)=>listener.close(e=>e?no(e):ok()));return port;
}

async function startFixture(t){
 const directory=await mkdtemp(join(tmpdir(),'snake-pg-clan-'));
 try{
  const ownerPassword=randomBytes(24).toString('hex'),password=randomBytes(24).toString('hex'),
   port=await availablePort();
  const instance=new EmbeddedPostgres({databaseDir:join(directory,'db'),user:'snakeqa',password:ownerPassword,
   port,persistent:true,authMethod:'scram-sha-256',initdbFlags:['--locale=C','--encoding=UTF8'],
   postgresFlags:['-c','listen_addresses=127.0.0.1','-c','unix_socket_directories=',
    '-c','fsync=on','-c','synchronous_commit=on'],onLog(){},onError(){}});
  await instance.initialise();await instance.start();
  let stopped=false,owner;
  t.after(async()=>{
   try{try{await owner?.end();}finally{if(!stopped)await instance.stop();}}
   finally{await rm(directory,{recursive:true,force:true});}
  });
  const ownerConnect=async()=>{owner=instance.getPgClient('postgres','127.0.0.1');await owner.connect();
   await owner.query("SET statement_timeout='5s'");return owner;};
  await ownerConnect();
  // Generated fixture-only hex value; nothing credential-shaped is reported.
  await owner.query("CREATE ROLE snake_runtime LOGIN NOINHERIT PASSWORD '"+password+"'");
  const pool=()=>new Pool({host:'127.0.0.1',port,user:'snake_runtime',password,database:'postgres',
   max:5,statement_timeout:5000,connectionTimeoutMillis:4000});
  return {directory,pool,owner:()=>owner,
   async restart(){await owner.end();await instance.stop();stopped=true;await instance.start();stopped=false;await ownerConnect();},
   tool:(binary,args)=>runTool(join(process.env.SNAKE_PG_BIN_DIR,binary),
    ['--host=127.0.0.1','--port='+port,'--username=snakeqa','--dbname=postgres','--no-password',...args],
    {env:{PATH:process.env.PATH,PGPASSWORD:ownerPassword},timeout:12000})
  };
 }catch(error){await rm(directory,{recursive:true,force:true});throw error;}
}

async function serve(accounts){
 const server=createServer(async(req,res)=>{
  if(!await accounts.handle(req,res)){res.writeHead(404);res.end();}
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const root='http://127.0.0.1:'+server.address().port;
 const call=async(path,{body,actor,id,headers={}}={})=>{
  const response=await fetch(root+'/api/account/'+path,{method:body===undefined?'GET':'POST',
   signal:AbortSignal.timeout(6000),
   headers:{origin:root,...(actor?{cookie:actor.cookie}:{}),...(id?{'X-Snake-Account-Id':id}:{}),
    ...(body===undefined?{}:{'content-type':'application/json'}),...headers},
   body:body===undefined?undefined:JSON.stringify(body)});
  return {status:response.status,id:response.headers.get('x-snake-account-id'),
   row:await response.json(),cookie:response.headers.getSetCookie()?.[0]?.split(';')[0]};
 };
 return {call,close:async()=>{await new Promise(ok=>server.close(ok));await accounts.close();}};
}

const clans={clansEnabled:true,accountEconomyProfile:'demo-v1'};
const credentials=name=>({username:name,password:'synthetic-clan-lab-pass'});
const register=async(call,name)=>{
 const response=await call('register',{body:credentials(name)});
 assert.equal(response.status,201,response.row.error);
 return {id:String(response.row.id),cookie:response.cookie,name};
};
const readClan=(call,actor)=>call('clan',{actor,id:actor.id});
const postClan=(call,actor,suffix,body)=>call('clan'+suffix,{actor,id:actor.id,body});
const supported=t=>t.diagnostic('Native PostgreSQL hosts are isolated fresh numeric-loopback fixtures, no hosted coverage');

test('opt-in PG clan store: explicit migration, scoped API, roster transfer, restart and optional real restore', {timeout:40000},async t=>{
 supported(t);
 const f=await startFixture(t);
 for(const name of baseFiles)await f.owner().query(await sql(name));
 {
  const ordinary=makePostgresAccounts(f.pool());
  assert.equal(isLocalPostgresClanAdapter(ordinary),false);
  const a=await serve(ordinary);
  try{assert.equal((await a.call('clan')).status,404);}finally{await a.close();}
 }
 await assert.rejects(openLocalPostgresClanAccounts(f.pool(),clans),/postgres_clans_schema_not_ready/);
 await f.owner().query(await sql('clans-v1.sql'));
 await assert.rejects(openLocalPostgresClanAccounts(f.pool(),clans),/postgres_clans_schema_not_ready/);
 await f.owner().query(await sql('clans-runtime-grants-v1.sql'));
 const alpha=await serve(await openLocalPostgresClanAccounts(f.pool(),clans));
 let a,b,d,c,pending;
 try{
  assert.equal((await alpha.call('clan')).status,401);
  [a,b,d,c]=await Promise.all(['ClanLeader','OtherLeader','ClanMember','ClanInvitee'].map(name=>register(alpha.call,name)));
  assert.equal((await alpha.call('clan',{actor:a,body:{name:'First Club',tag:'FIRST'}})).row.error,'clan_account_changed');
  const first=await postClan(alpha.call,a,'',{name:'Первый клан',tag:'FIRST'});
  assert.equal(first.status,201,first.row.error);assert.equal(first.id,a.id);
  assert.deepEqual(first.row.clan.members,[{name:a.name,role:'owner'}]);
  assert.equal((await postClan(alpha.call,b,'',{name:'Second Club',tag:'SEC'})).status,201);
  for(const [owner,member] of [[a,d],[b,d],[a,c]])assert.equal(
   (await postClan(alpha.call,owner,'/invite',{username:member.name})).status,200);
  const who=(await readClan(alpha.call,d)).row;
  const joined=await Promise.all(who.invites.map(({id})=>postClan(alpha.call,d,'/accept',{id})));
  assert.deepEqual(joined.map(x=>x.status).sort(),[200,409]);
  const tag=joined.find(x=>x.status===200).row.clan.tag,leader=tag==='FIRST'?a:b;
  assert.equal((await postClan(alpha.call,d,'/remove',{tag,username:leader.name})).row.error,'clan_owner_required');
  assert.equal((await postClan(alpha.call,c,'/remove',{tag:'?',username:'?'})).row.error,'clan_owner_required');
  assert.equal((await postClan(alpha.call,leader,'/transfer',{tag:'WRONG',username:d.name})).row.error,'clan_membership_changed');
  const transferred=await postClan(alpha.call,leader,'/transfer',{tag,username:d.name});
  assert.equal(transferred.status,200,transferred.row.error);
  assert.equal(transferred.row.clan.role,'member');
  assert.equal((await postClan(alpha.call,d,'/leave',{tag})).row.error,'clan_owner_cannot_leave');
  assert.equal((await postClan(alpha.call,d,'/remove',{tag,username:leader.name})).status,200);
  assert.equal((await readClan(alpha.call,leader)).row.clan,null);
  assert.equal((await alpha.call('me',{actor:leader})).row.balance,100);
  assert.deepEqual((await alpha.call('history',{actor:d})).row,{matches:[],nextCursor:null});
  const invitations=(await readClan(alpha.call,c)).row.invites;
  assert.equal(invitations.length,1);pending=invitations[0];
 }finally{await alpha.close();}
 await f.restart();
 const durable=await openDurablePostgresAccounts(f.pool(),{...clans,onAuthorityLost(){}});
 assert.equal(isLocalPostgresClanAdapter(durable),true);
 assert.equal(isLocalPostgresClanAdapter({localClanProfileAvailable:()=>true}),false);
 const beta=await serve(durable);
 try{
  assert.equal((await readClan(beta.call,d)).row.clan.role,'owner');
  assert.deepEqual((await readClan(beta.call,c)).row.invites,[pending]);
 }finally{await beta.close();}
 if(process.env.SNAKE_PG_BIN_DIR){
  for(const name of ['pg_dump','pg_restore'])await access(join(process.env.SNAKE_PG_BIN_DIR,name),constants.X_OK);
  const snapshot=join(f.directory,'synthetic-clans.dump');
  await f.tool('pg_dump',['--format=custom','--schema=snake_lab','--no-owner','--no-acl','--file='+snapshot]);
  const g=await startFixture(t);
  await g.tool('pg_restore',['--exit-on-error','--single-transaction','--no-owner','--no-acl',snapshot]);
  for(const name of ['runtime-grants.sql','clans-runtime-grants-v1.sql'])await g.owner().query(await sql(name));
  const restored=await serve(await openLocalPostgresClanAccounts(g.pool(),clans));
  try{
   assert.equal((await readClan(restored.call,d)).row.clan.role,'owner');
   assert.deepEqual((await readClan(restored.call,c)).row.invites,[pending]);
   assert.equal((await postClan(restored.call,c,'/accept',{id:pending.id})).status,200);
   assert.equal((await postClan(restored.call,c,'/accept',{id:pending.id})).status,409);
   assert.equal((await restored.call('me',{actor:c})).row.balance,100);
  }finally{await restored.close();}
  t.diagnostic('Actual pg_dump + fresh-cluster pg_restore retained owner, membership and pending invite');
 }else t.diagnostic('Set SNAKE_PG_BIN_DIR for the separate fresh-cluster pg_dump/pg_restore proof.');
});
