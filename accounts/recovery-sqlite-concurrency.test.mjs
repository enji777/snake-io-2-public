import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import {PASSWORD_KDF} from './password-kdf.mjs';
import {generateRecoveryCodes,recoveryCodeDigest} from './recovery-code.mjs';
import {makeSQLiteRecoveryRepository} from './recovery-sqlite.mjs';

const NAME='synth_recovery_worker';
const SESSION='a'.repeat(64), PEER='b'.repeat(64), OTHER='c'.repeat(64);
const credentials=(salt,verifier)=>({salt:salt.repeat(32),verifier:verifier.repeat(128),password_kdf:PASSWORD_KDF});
const OLD=credentials('1','2');
const NEW=[credentials('3','4'),credentials('5','6')];
const clock=()=>100;

function open(path){
 const db=new DatabaseSync(path);
 db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=10000;');
 return db;
}

if(!isMainThread){
 const {path,signals:buffer,code,credential}=workerData;
 const signals=new Int32Array(buffer);
 const db=open(path);
 let result,armed=false;
 try{
  // Observe entry at the real BEGIN IMMEDIATE call without altering SQL or
  // replacing the connection. Repository SQL still uses this worker's own DB.
  const observed={
   prepare:sql=>db.prepare(sql),
   exec(sql){
    if(armed&&sql==='BEGIN IMMEDIATE')Atomics.add(signals,1,1);
    return db.exec(sql);
   }
  };
  const repo=makeSQLiteRecoveryRepository(observed,{now:clock});
  const snapshot=repo.readRedeemSnapshot(NAME,code);
  assert.ok(snapshot);
  parentPort.postMessage({kind:'ready',generation:snapshot.generation,epoch:snapshot.auth_epoch});
  assert.notEqual(Atomics.wait(signals,0,0,10000),'timed-out','test start barrier');
  assert.equal(Atomics.load(signals,0),1);
  armed=true;
  try{result=repo.consumeFromSnapshot({snapshot,code,credential});}
  finally{Atomics.add(signals,2,1);}
 }finally{db.close();}
 parentPort.postMessage({kind:'result',result});
 parentPort.close();
}else{
 async function fixture(t){
  const dir=await mkdtemp(join(tmpdir(),'snake-synthetic-recovery-race-'));
  const path=join(dir,'fixture.sqlite');
  const dbs=[],workers=[];
  t.after(async()=>{
   await Promise.allSettled(workers.map(worker=>worker.terminate()));
   try{for(const db of dbs.reverse())db.close();}
   finally{await rm(dir,{recursive:true,force:true});}
  });
  const primary=open(path);dbs.push(primary);
  primary.exec(`
   PRAGMA journal_mode=WAL;
   CREATE TABLE accounts(
    id INTEGER PRIMARY KEY,name_key TEXT NOT NULL UNIQUE,
    salt TEXT NOT NULL,verifier TEXT NOT NULL,password_kdf TEXT,
    auth_epoch INTEGER NOT NULL DEFAULT 0 CHECK(auth_epoch BETWEEN 0 AND 9007199254740991),
    balance INTEGER NOT NULL,equipped TEXT
   ) STRICT;
   CREATE TABLE sessions(
    token_digest TEXT PRIMARY KEY,account_id INTEGER NOT NULL REFERENCES accounts(id),
    expires_at INTEGER NOT NULL
   ) STRICT;
  `);
  const account=primary.prepare('INSERT INTO accounts VALUES(?,?,?,?,?,0,40,?)');
  account.run(1,NAME,OLD.salt,OLD.verifier,OLD.password_kdf,'mint');
  account.run(2,'synthetic_other',OLD.salt,OLD.verifier,OLD.password_kdf,null);
  const session=primary.prepare('INSERT INTO sessions VALUES(?,?,1000)');
  session.run(SESSION,1);session.run(PEER,1);session.run(OTHER,2);
  const repo=makeSQLiteRecoveryRepository(primary,{now:clock});
  return {primary,path,repo,workers,peer(){
   const db=open(path);dbs.push(db);
   return makeSQLiteRecoveryRepository(db,{now:clock});
  }};
 }

 function prepIssue(repo,sessionDigest){
  const snapshot=repo.readIssueSnapshot(sessionDigest);
  assert.ok(snapshot);
  const codes=generateRecoveryCodes();
  const digests=codes.map(code=>recoveryCodeDigest(snapshot.id,snapshot.generation+1,code));
  return {codes,args:{sessionDigest,snapshot,digests}};
 }

 function racer(f,signals,code,credential){
  const worker=new Worker(new URL(import.meta.url),{execArgv:[],workerData:{path:f.path,signals,code,credential}});
  f.workers.push(worker);
  const ready=Promise.withResolvers(),result=Promise.withResolvers();
  let stage=0;
  const fail=error=>{ready.reject(error);result.reject(error);};
  void ready.promise.catch(()=>{});void result.promise.catch(()=>{});
  worker.on('message',message=>{
   if(stage===0&&message.kind==='ready'){stage=1;ready.resolve(message);return;}
   if(stage===1&&message.kind==='result'){stage=2;result.resolve(message.result);return;}
   fail(Error('unexpected fixture worker message'));
  });
  worker.on('error',fail);
  worker.on('exit',code=>{if(code!==0||stage!==2)fail(Error('fixture worker exited before result'));});
  return {ready:ready.promise,result:result.promise};
 }

 async function waitForBoth(signals){
  const until=performance.now()+5000;
  while(Atomics.load(signals,1)!==2&&performance.now()<until)await delay(5);
  assert.equal(Atomics.load(signals,1),2,'both physical writers reached BEGIN IMMEDIATE');
 }

 test('same recovery code has exactly one winning transaction on contending file-backed SQLite connections',{timeout:24000},async t=>{
  const f=await fixture(t);
  const issued=prepIssue(f.repo,SESSION);
  assert.deepEqual(f.repo.issueFromVerifiedSnapshot(issued.args),{generation:1});
  const signals=new Int32Array(new SharedArrayBuffer(3*Int32Array.BYTES_PER_ELEMENT));
  const racers=NEW.map(credential=>racer(f,signals.buffer,issued.codes[0],credential));
  assert.deepEqual(await Promise.all(racers.map(r=>r.ready)),[
   {kind:'ready',generation:1,epoch:0},{kind:'ready',generation:1,epoch:0}
  ]);
  f.primary.exec('BEGIN IMMEDIATE');
  try{
   Atomics.store(signals,0,1);
   Atomics.notify(signals,0,2);
   await waitForBoth(signals);
   await delay(35);
   assert.equal(Atomics.load(signals,2),0,'both workers are held behind third connection writer lock');
   assert.equal(f.primary.prepare('SELECT auth_epoch FROM accounts WHERE id=1').get().auth_epoch,0);
  }finally{f.primary.exec('COMMIT');}
  const results=await Promise.all(racers.map(r=>r.result));
  assert.ok(results.every(x=>typeof x==='boolean'));
  assert.equal(results.filter(Boolean).length,1);
  const winner=NEW[results.indexOf(true)];
  assert.deepEqual({...f.primary.prepare('SELECT salt,verifier,password_kdf,auth_epoch,balance,equipped FROM accounts WHERE id=1').get()},
   {...winner,auth_epoch:1,balance:40,equipped:'mint'});
  assert.equal(f.primary.prepare('SELECT count(*) AS n FROM account_recovery_codes_v1 WHERE used_at IS NOT NULL').get().n,1);
  assert.deepEqual(f.primary.prepare('SELECT token_digest FROM sessions ORDER BY token_digest').all().map(row=>row.token_digest),[OTHER]);
  assert.equal(f.repo.readRedeemSnapshot(NAME,issued.codes[0]),null);
  assert.ok(f.repo.readRedeemSnapshot(NAME,issued.codes[1]),'an unused same-generation code remains available');
 });

 test('independent file connection sees rotation and refuses its stale generation and redemption snapshots',{timeout:12000},async t=>{
  const f=await fixture(t),peer=f.peer();
  const old=prepIssue(f.repo,SESSION);
  assert.deepEqual(f.repo.issueFromVerifiedSnapshot(old.args),{generation:1});
  const staleCode=peer.readRedeemSnapshot(NAME,old.codes[0]);
  const staleIssue=prepIssue(peer,PEER),winner=prepIssue(f.repo,SESSION);
  assert.ok(staleCode);
  // Sequential after capturing, intentionally not a second contention proof.
  assert.deepEqual(f.repo.issueFromVerifiedSnapshot(winner.args),{generation:2});
  assert.equal(peer.issueFromVerifiedSnapshot(staleIssue.args),null);
  assert.equal(peer.consumeFromSnapshot({snapshot:staleCode,code:old.codes[0],credential:NEW[0]}),false);
  assert.equal(peer.readRedeemSnapshot(NAME,old.codes[0]),null);
  assert.equal(peer.readRedeemSnapshot(NAME,winner.codes[0]).generation,2);
  assert.deepEqual(f.primary.prepare('SELECT DISTINCT generation FROM account_recovery_codes_v1').all().map(row=>row.generation),[2]);
  assert.equal(f.primary.prepare('SELECT auth_epoch FROM accounts WHERE id=1').get().auth_epoch,0);
  assert.equal(f.primary.prepare('SELECT count(*) AS n FROM sessions').get().n,3);
 });
}
