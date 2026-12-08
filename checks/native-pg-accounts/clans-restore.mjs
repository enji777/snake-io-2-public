/** Native disposable PostgreSQL export/restore of the opt-in clan projection. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm,chmod} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename,join} from 'node:path';
import {openDurablePostgresServer} from '../../accounts/postgres-lab/durable-server.mjs';
import {sealBackupArchive,openVerifiedBackupArchive} from './backup-archive.mjs';

const dir=new URL('../../accounts/postgres-lab/',import.meta.url);
const {Pool,Client}=createRequire(new URL('package.json',dir))('pg');
const {default:EmbeddedPostgres}=await import(new URL('node_modules/embedded-postgres/dist/index.js',dir));
const pgBin=process.env.SNAKE_PG_BIN_DIR;
assert.ok(typeof pgBin==='string'&&pgBin.startsWith('/'));
for(const program of ['pg_dump','pg_restore'])
 assert.match(execFileSync(join(pgBin,program),['--version'],{encoding:'utf8'}),/PostgreSQL\) 17\./);
const host='127.0.0.1';
const hex=()=>randomBytes(24).toString('hex');
const reserve=async()=>{
 const s=createServer().listen(0,host);await once(s,'listening');
 const port=s.address().port;await new Promise((ok,no)=>s.close(e=>e?no(e):ok()));return port;
};
const work=await mkdtemp(join(tmpdir(),'snake-clan-pg-backup-'));
const clusters=[];
let app,lost=false,origin,phase='setup';
async function cluster(name){
 const port=await reserve(),root=join(work,name),ownerPassword=hex(),runtime=hex();
 const c={port,root,ownerPassword,runtime,engine:null,owner:null,started:false};
 clusters.push(c);
 c.engine=new EmbeddedPostgres({databaseDir:root,user:'snakeqa',password:ownerPassword,port,persistent:true,
  authMethod:'scram-sha-256',initdbFlags:['--locale=C','--encoding=UTF8'],
  postgresFlags:['-c','listen_addresses='+host,'-c','unix_socket_directories=','-c','fsync=on','-c','synchronous_commit=on'],
  onLog(){},onError(){}});
 await c.engine.initialise();await c.engine.start();c.started=true;
 c.owner=new Client({host,port,user:'snakeqa',password:ownerPassword,database:'postgres',connectionTimeoutMillis:4000,statement_timeout:5000});
 await c.owner.connect();
 await c.owner.query("CREATE ROLE snake_runtime LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+runtime+"'");
 const witness=(await c.owner.query(`SELECT host(inet_server_addr()) AS host,current_setting('data_directory') AS root,
   current_setting('server_version_num') AS version`)).rows[0];
 assert.equal(witness.host,host);assert.equal(witness.root,root);assert.match(witness.version,/^17[0-9]{4}$/);
 return c;
}
async function serve(c){
 lost=false;
 const pool=new Pool({host,port:c.port,user:'snake_runtime',password:c.runtime,database:'postgres',
  max:5,ssl:false,statement_timeout:5000,connectionTimeoutMillis:4000});
 try{
  app=await openDurablePostgresServer(pool,{accountsOptions:{clansEnabled:true,accountEconomyProfile:'demo-v1'},
    serverOptions:{localClans:true},onAuthorityLost(){lost=true;}});
 }catch(error){try{await pool.end();}catch{}throw error;}
 const ready=once(app,'listening');app.listen(0,host);await ready;
 origin='http://'+host+':'+app.address().port;
 assert.match(await (await fetch(origin+'/profile')).text(),/id="clans"/);
}
async function stop(){if(app){assert.equal(lost,false);await app.stop();app=null;}}
function pgTool(c,program,args,fd='ignore'){
 return execFileSync(join(pgBin,program),['--host='+host,'--port='+c.port,'--username=snakeqa','--dbname=postgres',
  '--no-password',...args],{env:{PATH:process.env.PATH,LD_LIBRARY_PATH:process.env.LD_LIBRARY_PATH??'',PGPASSWORD:c.ownerPassword},
  timeout:20000,stdio:[fd,'pipe','pipe']});
}
async function request(path,actor=null,body,expected=200){
 const headers={};
 if(actor){headers.Cookie=actor.cookie;headers['X-Snake-Account-Id']=String(actor.id);}
 if(body!==undefined){headers['Content-Type']='application/json';headers.Origin=origin;}
 const response=await fetch(origin+'/api/account/'+path,{method:body===undefined?'GET':'POST',headers,
  body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(6000)});
 const payload=await response.json();assert.equal(response.status,expected,payload.error??path);
 return {response,payload};
}
async function auth(path,username,password){
 const {response,payload}=await request(path,null,{username,password},path==='register'?201:200);
 return {username,password,id:payload.id,cookie:response.headers.getSetCookie()[0].split(';')[0]};
}
try {
 const src=await cluster('original');
 for(const name of ['schema.sql','account-schema.sql','runtime-grants.sql','lifecycle-v1.sql','password-kdf-v1.sql',
   'session-epoch-v1.sql','account-economy-fence-v1.sql','clans-v1.sql','clans-runtime-grants-v1.sql']){
  await src.owner.query(await readFile(new URL(name,dir),'utf8'));
 }
 phase='source HTTP';
 await serve(src);
 const owner=await auth('register','RestoreChief',hex()),member=await auth('register','RestoreMember',hex()),waiting=await auth('register','RestoreWaiting',hex());
 await request('clan',owner,{name:'Снежная бухта',tag:'SNOW'},201);
 await request('clan/invite',owner,{username:member.username});
 const invited=(await request('clan',member)).payload.invites[0];
 await request('clan/accept',member,{id:invited.id});
 await request('clan/transfer',owner,{tag:'SNOW',username:member.username});
 await request('clan/invite',member,{username:waiting.username});
 const users=[owner,member,waiting];
 const before=await Promise.all(users.map(async actor=>({clan:(await request('clan',actor)).payload,
  profile:(await request('me',actor)).payload})));
 assert.equal(before[0].clan.clan.role,'member');
 assert.equal(before[1].clan.clan.role,'owner');
 assert.equal(before[2].clan.invites.length,1);
 for(const p of before){assert.equal(p.profile.balance,100);assert.deepEqual(p.profile.recentMatches,[]);}
 await stop();
 phase='backup/restore';
 const archive=join(work,'clans.backup');
 pgTool(src,'pg_dump',['--format=custom','--schema=snake_lab','--file='+archive]);
 await chmod(archive,0o600);
 const sealed=await sealBackupArchive(work,basename(archive));
 const dest=await cluster('restored');
 assert.notEqual(src.port,dest.port);
 const verified=await openVerifiedBackupArchive(work,basename(archive),sealed);
 try{pgTool(dest,'pg_restore',['--exit-on-error','--single-transaction'],verified.fd);}
 finally{await verified.close();}
 await dest.owner.query('BEGIN; DELETE FROM snake_lab.login_session; UPDATE snake_lab.account_profile SET auth_epoch=auth_epoch+1; COMMIT;');
 phase='restored HTTP';
 await serve(dest);
 await request('clan',member,undefined,401);
 const after=await Promise.all(users.map(async actor=>{
  const signed=await auth('login',actor.username,actor.password);
  return {clan:(await request('clan',signed)).payload,profile:(await request('me',signed)).payload,signed};
 }));
 for(let i=0;i<before.length;i++){
  assert.deepEqual({clan:after[i].clan,profile:after[i].profile},before[i]);
 }
 const admitted=await request('clan/accept',after[2].signed,{id:after[2].clan.invites[0].id});
 assert.equal(admitted.payload.clan.members.length,3);
 await request('clan/accept',after[2].signed,{id:after[2].clan.invites[0].id},409);
 await request('clan/remove',after[1].signed,{tag:'SNOW',username:owner.username});
 assert.equal((await request('clan',after[0].signed)).payload.clan,null);
 const final=(await request('clan',after[1].signed)).payload.clan;
 assert.deepEqual(final.members.map(m=>m.name),[member.username,waiting.username]);
 console.log(JSON.stringify({version:'PostgreSQL 17',archiveBytes:sealed.bytes,isolatedRestore:true,memberScope:true,
  rolesRosterInviteAndWalletSurvive:true,oldSessionsRevoked:true,repeatAcceptRefused:true,restoredOwnerCanManage:true}));
}catch(error){console.error('Clan PostgreSQL restore witness failed during '+phase+': '+(error.code??error.name));throw error;}
finally{
 try{if(app)await app.stop();}
 finally{
  for(const c of clusters.reverse()){
   try{if(c.owner)await c.owner.end();}finally{if(c.started)await c.engine.stop();}
  }
  await rm(work,{recursive:true,force:true});
 }
}
