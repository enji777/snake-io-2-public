import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {makeRecoveryService} from './recovery-service.mjs';
import {makeSQLiteRecoveryRepository} from './recovery-sqlite.mjs';
import {makePasswordRecord,verifyPasswordRecord} from './password-kdf.mjs';
import {recoveryCodeDigest} from './recovery-code.mjs';

const OWN='a'.repeat(64),OTHER='b'.repeat(64);
const PASSWORD='synthetic-initial-phrase-001',NEW_PASSWORD='synthetic-next-phrase-002';
const SYNTHETIC_CODE='aabbccdd-eeff0011-23456789-abcdef03';
const issueInput={sessionDigest:OWN,currentPassword:PASSWORD};
const redemption={username:'Mech_A',code:SYNTHETIC_CODE,newPassword:NEW_PASSWORD};
function harness(overrides={}){
 const events=[];
 const issueSnapshot={id:1,generation:0},redeemSnapshot={id:1,generation:1};
 let occupied=0;
 const repository={
  readIssueSnapshot(hash){events.push('issue_lookup');return hash===OWN?issueSnapshot:null;},
  issueFromVerifiedSnapshot({snapshot,sessionDigest,digests}){
   events.push('issue_commit');
   assert.equal(snapshot,issueSnapshot);assert.equal(sessionDigest,OWN);assert.equal(digests.length,10);
   assert.ok(digests.every(digest=>/^[a-f0-9]{64}$/.test(digest)));
   return {generation:1};
  },
  readRedeemSnapshot(name,code){
   events.push('redeem_lookup');
   return name==='mech_a'&&code===SYNTHETIC_CODE.replaceAll('-','')?redeemSnapshot:null;
  },
  consumeFromSnapshot({snapshot,code,credential}) {
   events.push('redeem_commit');
   assert.equal(snapshot,redeemSnapshot);assert.equal(code,SYNTHETIC_CODE.replaceAll('-',''));
   assert.deepEqual(credential,{syntheticVerifier:true});
   return true;
  },
  ...overrides.repository
 };
 const kdf={
  verifyPasswordRecord(password,snapshot){
   events.push('verify');return snapshot===issueSnapshot&&password===PASSWORD;
  },
  makePasswordRecord(password){
   events.push('derive');assert.equal(password,NEW_PASSWORD);return {syntheticVerifier:true};
  },
  ...overrides.kdf
 };
 const tryAcquire=overrides.tryAcquire??(kind=>{
  events.push('admit_'+kind);
  if(occupied)return null;
  occupied++;
  return ()=>{events.push('release_'+kind);occupied--;};
 });
 return {repository,events,service:makeRecoveryService(repository,{tryAcquire,kdf}),get occupied(){return occupied;}};
}
test('recovery requires injected admission and malformed input performs no I/O',async()=>{
 const {repository,service,events}=harness();
 assert.throws(()=>makeRecoveryService(repository),/recovery_service_configuration_invalid/);
 for(const input of [null,undefined,[],{},{...issueInput,sessionDigest:OWN+'\n'},{...issueInput,currentPassword:'a'.repeat(10000)}])
  assert.deepEqual(await service.issue(input),{status:'invalid'});
 for(const input of [null,undefined,[],{},{...redemption,username:'Mech A'},{...redemption,code:SYNTHETIC_CODE+'\n'},
   {...redemption,newPassword:'too short'},{...redemption,newPassword:'🗝'.repeat(65)}])
  assert.deepEqual(await service.redeem(input),{status:'invalid'});
 assert.deepEqual(events,[]);
 const blocked=harness({tryAcquire:()=>null});
 assert.deepEqual(await blocked.service.issue(issueInput),{status:'busy'});
 assert.deepEqual(await blocked.service.redeem(redemption),{status:'busy'});
 assert.deepEqual(blocked.events,[]);
});

test('issuance performs one verification and discloses codes only after the durable CAS',async()=>{
 const h=harness();
 const cases=[{...issueInput,sessionDigest:OTHER},{...issueInput,currentPassword:'synthetic-wrong-password'}];
 for(const input of cases){
  assert.deepEqual(await h.service.issue(input),{status:'denied'});
  assert.deepEqual(h.events.splice(0),['admit_issue','issue_lookup','verify','release_issue']);
 }
 let committedDigests;
 const existing=h.repository.issueFromVerifiedSnapshot;
 h.repository.issueFromVerifiedSnapshot=payload=>{committedDigests=payload.digests;return existing(payload);};
 const issued=await h.service.issue(issueInput);
 assert.equal(issued.status,'issued');assert.equal(issued.generation,1);
 assert.equal(issued.codes.length,10);
 assert.deepEqual(issued.codes.map(code=>recoveryCodeDigest(1,1,code)),committedDigests);
 assert.ok(issued.codes.every(code=>!committedDigests.includes(code)));
 assert.deepEqual(h.events.splice(0),['admit_issue','issue_lookup','verify','issue_commit','release_issue']);
 h.repository.issueFromVerifiedSnapshot=()=>null; // concurrent rotation CAS failed
 const denied=await h.service.issue(issueInput);
 assert.deepEqual(denied,{status:'denied'});
 assert.equal(denied.codes,undefined);
 assert.equal(h.occupied,0);
});

test('redeem does one derivation for unknown, wrong or valid codes; CAS denial stays generic',async()=>{
 const h=harness();
 for(const input of [{...redemption,username:'Missing'},{...redemption,code:'1'.repeat(32)}]){
  assert.deepEqual(await h.service.redeem(input),{status:'denied'});
  assert.deepEqual(h.events.splice(0),['admit_redeem','redeem_lookup','derive','release_redeem']);
 }
 assert.deepEqual(await h.service.redeem(redemption),{status:'changed'});
 assert.deepEqual(h.events.splice(0),['admit_redeem','redeem_lookup','derive','redeem_commit','release_redeem']);
 h.repository.consumeFromSnapshot=()=>false;
 assert.deepEqual(await h.service.redeem(redemption),{status:'denied'});
 assert.equal(h.occupied,0);
});

test('a pending KDF holds one shared slot; concurrent issue returns busy; operational errors are sanitized',async()=>{
 const entered=Promise.withResolvers(),finish=Promise.withResolvers();
 const h=harness({kdf:{async makePasswordRecord(){entered.resolve();return await finish.promise;}}});
 const attempt=h.service.redeem(redemption);
 await entered.promise;
 assert.equal(h.occupied,1);
 assert.deepEqual(await h.service.issue(issueInput),{status:'busy'});
 assert.equal(h.events.includes('issue_lookup'),false);
 finish.resolve({syntheticVerifier:true});
 assert.deepEqual(await attempt,{status:'changed'});
 assert.equal(h.occupied,0);
 h.repository.consumeFromSnapshot=()=>{throw Error('sensitive-synthetic-credential-or-code');};
 await assert.rejects(h.service.redeem(redemption),error=>error.message==='recovery_service_unavailable'&&error.cause===undefined);
 assert.equal(h.occupied,0);
});

test('default KDF and real in-memory SQLite issue then recover without leaving sessions',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec(`CREATE TABLE accounts(id INTEGER PRIMARY KEY,name_key TEXT,salt TEXT,verifier TEXT,password_kdf TEXT,auth_epoch INTEGER) STRICT;
  CREATE TABLE sessions(account_id INTEGER REFERENCES accounts(id),token_digest TEXT PRIMARY KEY,expires_at INTEGER) STRICT;`);
 const initial=await makePasswordRecord(PASSWORD);
 db.prepare("INSERT INTO accounts VALUES (1,'mech_a',?,?,?,0)").run(initial.salt,initial.verifier,initial.password_kdf);
 db.prepare('INSERT INTO sessions VALUES (1,?,9999)').run(OWN);
 const repo=makeSQLiteRecoveryRepository(db,{now:()=>100});
 const service=makeRecoveryService(repo,{tryAcquire:()=>()=>{}});
 const issued=await service.issue(issueInput);
 assert.equal(issued.status,'issued');
 const res=await service.redeem({...redemption,code:issued.codes[0]});
 assert.deepEqual(res,{status:'changed'});
 const record=db.prepare('SELECT salt,verifier,password_kdf,auth_epoch FROM accounts WHERE id=1').get();
 assert.equal(record.auth_epoch,1);
 assert.equal(await verifyPasswordRecord(NEW_PASSWORD,record),true);
 assert.equal(db.prepare('SELECT count(*) AS total FROM sessions').get().total,0);
 assert.equal(await verifyPasswordRecord(PASSWORD,record),false);
});
