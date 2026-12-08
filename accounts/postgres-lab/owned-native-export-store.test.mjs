import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import {Client,Pool} from 'pg';
import {makeAccountExportAttachment} from '../account-export-attachment.mjs';
import {makePasswordRecord,verifyPasswordRecord} from '../password-kdf.mjs';
import {makeOwnedNativeExportStore} from './owned-native-export-store.mjs';

const syntheticPassword='Native-own-export-fixture-password-11';
const cryptoId=()=>randomBytes(32).toString('hex');
const ownerId=9_007_199_254_740_991;
const peerId=9_007_199_254_740_990;

async function fixture(t){
 const binding=createServer().listen(0,'127.0.0.1');
 await once(binding,'listening');
 const {port}=binding.address();
 await new Promise((ok,no)=>binding.close(error=>error?no(error):ok()));
 const directory=await mkdtemp(join(tmpdir(),'snake-native-export-store-'));
 const ownerPass=randomBytes(24).toString('hex'),runtimePass=randomBytes(24).toString('hex');
 const embedded=new EmbeddedPostgres({user:'snakeqa',password:ownerPass,port,
  databaseDir:join(directory,'db'),persistent:true,authMethod:'scram-sha-256',
  initdbFlags:['--locale=C','--encoding=UTF8'],
  postgresFlags:['-c','listen_addresses=127.0.0.1','-c','unix_socket_directories='],onLog:()=>{}});
 const base={host:'127.0.0.1',port,database:'postgres',ssl:false,statement_timeout:2000,connectionTimeoutMillis:1500};
 const admin=new Client({...base,user:'snakeqa',password:ownerPass});
 const pool=new Pool({...base,user:'snake_runtime',password:runtimePass,max:2});
 admin.on('error',()=>{});
 pool.on('error',()=>{});
 let started=false;
 t.after(async()=>{
  await Promise.allSettled([pool.end(),admin.end()]);
  if(started)await embedded.stop();
  await rm(directory,{force:true,recursive:true});
 });
 await embedded.initialise();
 await embedded.start();started=true;
 await admin.connect();
 for(const f of ['schema.sql','account-schema.sql'])await admin.query(await readFile(new URL(f,import.meta.url),'utf8'));
 await admin.query("CREATE ROLE snake_runtime LOGIN NOINHERIT PASSWORD '"+runtimePass+"'");
 await admin.query(await readFile(new URL('runtime-grants.sql',import.meta.url),'utf8'));
 const passwordRecord=await makePasswordRecord(syntheticPassword);
 const now=Date.now(),expires=now+120_000;
 const own=cryptoId(),peer=cryptoId(),alternate=cryptoId(),expired=cryptoId();
 for(const [id,balance,name,skin,digest] of [[ownerId,120,'ExporterOwn','mint',own],[peerId,880,'OtherPrivate42','rose',peer]]){
  await admin.query('INSERT INTO snake_lab.players(id,balance) VALUES ($1,$2)',[String(id),balance]);
  await admin.query(`INSERT INTO snake_lab.account_profile(id,name,name_key,salt,verifier,password_kdf,equipped,created_at)
   VALUES($1,$2,lower($2),$3,$4,$5,$6,$7)`,
   [String(id),name,passwordRecord.salt,passwordRecord.verifier,passwordRecord.password_kdf,skin,now]);
  await admin.query('INSERT INTO snake_lab.owned_cosmetic VALUES($1,$2)',[String(id),skin]);
  await admin.query('INSERT INTO snake_lab.login_session VALUES($1,$2,$3)',[digest,String(id),expires]);
 }
 for(const [digest,until] of [[alternate,expires],[expired,now-10]])
  await admin.query('INSERT INTO snake_lab.login_session VALUES($1,$2,$3)',[digest,String(ownerId),until]);
 const seed=async(id,suffix,score,settled,sec)=>{
  const match='private-match-'+suffix,seat='private-seat-'+suffix,at=now+sec*1000;
  const payload=JSON.stringify({arena:'night',cause:'time',ranking:[
   {id:seat,nick:'private player name',rank:1,score},
   {id:'private-peer-seat',nick:'private rival name',rank:2,score:1}
  ]});
  await admin.query(`INSERT INTO snake_lab.match_receipts(match_id,payload,finish_at,settled_at)
    VALUES($1,$2,to_timestamp($3::bigint/1000.0),CASE WHEN $4::boolean THEN clock_timestamp() ELSE NULL END)`,
   [match,payload,at,settled]);
  await admin.query('INSERT INTO snake_lab.match_outcome VALUES($1,$2,$3,10,\'paid\')',[String(id),match,seat]);
 };
 for(let i=0;i<22;i++)await seed(ownerId,String(i).padStart(2,'0'),i,true,-100+i);
 await seed(ownerId,'pending',44,false,-2);
 await seed(peerId,'peer',55,true,-1);
 return {admin,pool,own,peer,alternate,expired,passwordRecord,expires};
}

test('true native PostgreSQL export reads a single fresh proof-bound private view', {timeout:30000}, async t=>{
 const f=await fixture(t);
 const {rows:[current]}=await f.pool.query('SELECT current_user AS role');
 assert.equal(current.role,'snake_runtime');
 const calls=[];
 const store=makeOwnedNativeExportStore({query:(sql,bind)=>{calls.push(sql);return f.pool.query(sql,bind);}});
 assert.equal(await store.loadCredential(f.own,peerId),null);
 assert.equal(await store.loadCredential(f.peer,ownerId),null);
 assert.equal(await store.loadCredential(f.expired,ownerId),null);
 const cred=await store.loadCredential(f.own,ownerId);
 assert.equal(cred.id,ownerId);assert.equal(cred.auth_epoch,0);assert.equal(cred.expires_at,f.expires);
 assert.equal(await verifyPasswordRecord(syntheticPassword,cred),true);
 assert.equal(await store.readVerifiedSnapshot(f.alternate,cred),null);
 assert.equal(await store.readVerifiedSnapshot(f.own,{...cred}),null);
 const before=calls.length,reauthenticatedAt=Date.now();
 await f.admin.query('UPDATE snake_lab.players SET balance=133 WHERE id=$1',[String(ownerId)]);
 const snapshot=await store.readVerifiedSnapshot(f.own,cred);
 assert.equal(calls.length,before+1);
 assert.equal(snapshot.profile.name,'ExporterOwn');
 assert.equal(snapshot.profile.balance,133);
 assert.equal(snapshot.profile.equipped,'mint');
 assert.deepEqual(snapshot.inventory,[{owner:String(ownerId),item:'mint'}]);
 assert.deepEqual(snapshot.history.rows.map(row=>row.score),Array.from({length:20},(_,i)=>21-i));
 assert.equal(await store.readVerifiedSnapshot(f.own,cred),null);

 const sessionRef={},proof={};
 const attachment=makeAccountExportAttachment({readGrant:()=>({
  purpose:'own-account-export-v1',sessionRef,subject:String(ownerId),reauthenticatedAt,expiresAt:reauthenticatedAt+15_000
 })})({sessionRef,proof,snapshot});
 assert.ok(attachment.body.length<32*1024);
 const body=attachment.body.toString();
 assert.doesNotMatch(body,/OtherPrivate42|private.match|private.seat|private rival|9007199254740991|\brose\b|verifier|session_digest/);
 assert.equal(JSON.parse(body).settledMatchHistory.rows.length,20);
 assert.equal(JSON.parse(body).profile.balance,133);

 const altered=await store.loadCredential(f.own,ownerId);
 await f.admin.query('UPDATE snake_lab.login_session SET expires_at=expires_at+1 WHERE digest=$1',[f.own]);
 assert.equal(await store.readVerifiedSnapshot(f.own,altered),null);
 const rebound=await store.loadCredential(f.own,ownerId);
 await f.admin.query('UPDATE snake_lab.account_profile SET password_kdf=NULL WHERE id=$1',[String(ownerId)]);
 assert.equal(await store.readVerifiedSnapshot(f.own,rebound),null);
 const legacy=await store.loadCredential(f.own,ownerId);
 assert.equal(await verifyPasswordRecord(syntheticPassword,legacy),true);
 assert.ok(await store.readVerifiedSnapshot(f.own,legacy));
 const beforeEpoch=await store.loadCredential(f.own,ownerId);
 await f.admin.query('UPDATE snake_lab.account_profile SET auth_epoch=auth_epoch+1 WHERE id=$1',[String(ownerId)]);
 assert.equal(await store.readVerifiedSnapshot(f.own,beforeEpoch),null);
 const beforeRevocation=await store.loadCredential(f.alternate,ownerId);
 await f.admin.query('DELETE FROM snake_lab.login_session WHERE digest=$1',[f.alternate]);
 assert.equal(await store.readVerifiedSnapshot(f.alternate,beforeRevocation),null);
 assert.equal((await store.readVerifiedSnapshot(f.peer,await store.loadCredential(f.peer,peerId))).profile.name,'OtherPrivate42');
});

test('export storage rejects malformed credentials and driver errors without leaking raw data',async()=>{
 const store=makeOwnedNativeExportStore({async query(){throw Error('private SQL bind details');}});
 assert.equal(await store.loadCredential('bad',1),null);
 await assert.rejects(store.loadCredential('a'.repeat(64),1),{message:'account_export_unavailable'});
 await assert.rejects(makeOwnedNativeExportStore({async query(){return{rowCount:1,rows:[{private:'no'}]};}}).
  loadCredential('b'.repeat(64),1),{message:'account_export_unavailable'});
});
