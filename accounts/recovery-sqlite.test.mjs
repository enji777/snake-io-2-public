import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {PASSWORD_KDF} from './password-kdf.mjs';
import {generateRecoveryCodes,recoveryCodeDigest} from './recovery-code.mjs';
import {makeSQLiteRecoveryRepository} from './recovery-sqlite.mjs';

const OWN='a'.repeat(64),PEER='b'.repeat(64),OTHER='c'.repeat(64);
const V1={salt:'1'.repeat(32),verifier:'2'.repeat(128),password_kdf:PASSWORD_KDF};
const V2={salt:'3'.repeat(32),verifier:'4'.repeat(128),password_kdf:PASSWORD_KDF};
const V3={salt:'5'.repeat(32),verifier:'6'.repeat(128),password_kdf:PASSWORD_KDF};
function fixture(t){
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 db.exec(`
   CREATE TABLE accounts(id INTEGER PRIMARY KEY,name_key TEXT UNIQUE,salt TEXT,verifier TEXT,password_kdf TEXT,
     auth_epoch INTEGER NOT NULL DEFAULT 0,balance INTEGER,equipped TEXT) STRICT;
   CREATE TABLE sessions(token_digest TEXT PRIMARY KEY,account_id INTEGER REFERENCES accounts(id),expires_at INTEGER) STRICT;
   CREATE TABLE ledger(account_id INTEGER,delta INTEGER,item TEXT) STRICT;
   CREATE TABLE match_finals(id TEXT PRIMARY KEY,payload TEXT NOT NULL) STRICT;
   INSERT INTO ledger VALUES(1,-60,'mint');
   INSERT INTO match_finals VALUES('same-final','unchanged');
 `);
 const account=db.prepare('INSERT INTO accounts VALUES(?,?,?,?,?,0,40,?)');
 account.run(1,'old_snake',V1.salt,V1.verifier,V1.password_kdf,'mint');
 account.run(2,'other_snake',V1.salt,V1.verifier,V1.password_kdf,null);
 const addSession=(digest,id,expires=1000)=>db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest,id,expires);
 addSession(OWN,1);addSession(PEER,1);addSession(OTHER,2);
 let time=100;
 const now=()=>time;
 const left=makeSQLiteRecoveryRepository(db,{now}),right=makeSQLiteRecoveryRepository(db,{now});
 const credential=()=>({...db.prepare('SELECT salt,verifier,password_kdf,auth_epoch FROM accounts WHERE id=1').get()});
 const sessions=()=>db.prepare('SELECT token_digest FROM sessions ORDER BY token_digest').all().map(row=>row.token_digest);
 const rows=()=>db.prepare('SELECT generation,digest,used_at FROM account_recovery_codes_v1 WHERE account_id=1 ORDER BY digest').all().map(row=>({...row}));
 return {db,left,right,credential,sessions,rows,addSession,setTime:at=>{time=at;}};
}
function prepare(repo,sessionDigest=OWN){
 const snapshot=repo.readIssueSnapshot(sessionDigest);
 assert.ok(snapshot);
 const codes=generateRecoveryCodes();
 const digests=codes.map(code=>recoveryCodeDigest(snapshot.id,snapshot.generation+1,code));
 return {codes,args:{sessionDigest,snapshot,digests}};
}

test('rotation stores only ten digests, binds the reauthenticated live session and fences simultaneous generation',t=>{
 const {db,left,right,rows,sessions}=fixture(t);
 const first=prepare(left),also=prepare(right,PEER),other=prepare(right,OTHER);
 assert.equal(left.issueFromVerifiedSnapshot({...first.args,sessionDigest:PEER}),null);
 assert.equal(left.issueFromVerifiedSnapshot({...first.args,sessionDigest:OTHER}),null);
 assert.equal(left.issueFromVerifiedSnapshot({...first.args,snapshot:{...first.args.snapshot}}),null);
 assert.equal(right.issueFromVerifiedSnapshot(first.args),null);
 assert.equal(left.issueFromVerifiedSnapshot({...first.args,digests:[...first.args.digests.slice(0,9),first.args.digests[0]]}),null);
 assert.equal(left.issueFromVerifiedSnapshot({...first.args,digests:first.codes}),null);
 assert.deepEqual(rows(),[]);
 assert.deepEqual(left.issueFromVerifiedSnapshot(first.args),{generation:1});
 assert.equal(right.issueFromVerifiedSnapshot(also.args),null);
 assert.deepEqual(right.issueFromVerifiedSnapshot(other.args),{generation:1});
 assert.deepEqual(rows().map(row=>row.digest),[...first.args.digests].sort());
 assert.ok(rows().every(row=>row.generation===1&&row.used_at===null));
 assert.deepEqual(sessions(),[OWN,PEER,OTHER]);
 assert.equal(left.readRedeemSnapshot('other_snake',first.codes[0]),null);

 const second=prepare(left);
 const before=rows();
 db.exec(`CREATE TRIGGER reject_batch BEFORE INSERT ON account_recovery_codes_v1
  WHEN (SELECT count(*) FROM account_recovery_codes_v1 WHERE account_id=NEW.account_id)=2
  BEGIN SELECT RAISE(ABORT,'synthetic_rotate_failure'); END;`);
 assert.throws(()=>left.issueFromVerifiedSnapshot(second.args),/synthetic_rotate_failure/);
 assert.deepEqual(rows(),before);
 assert.ok(left.readRedeemSnapshot('old_snake',first.codes[0]));
 db.exec('DROP TRIGGER reject_batch');
 assert.deepEqual(left.issueFromVerifiedSnapshot(second.args),{generation:2});
 assert.equal(left.readRedeemSnapshot('old_snake',first.codes[0]),null);
 assert.deepEqual(rows().map(row=>row.digest),[...second.args.digests].sort());
});

test('one recovery wins per epoch and unused same-generation codes survive for a fresh attempt',t=>{
 const {db,left,right,credential,sessions,rows}=fixture(t);
 const issued=prepare(left);left.issueFromVerifiedSnapshot(issued.args);
 const [first,second]=issued.codes;
 const firstA=left.readRedeemSnapshot('OLD_SNAKE',first);
 const firstB=right.readRedeemSnapshot('old_snake',first);
 const secondB=right.readRedeemSnapshot('old_snake',second);
 assert.ok(firstA&&firstB&&secondB);
 assert.equal(left.consumeFromSnapshot({snapshot:firstA,code:second,credential:V2}),false);
 assert.equal(left.consumeFromSnapshot({snapshot:{...firstA},code:first,credential:V2}),false);
 assert.equal(left.consumeFromSnapshot({snapshot:firstA,code:first,credential:{...V2,verifier:'xyz'}}),false);
 assert.equal(left.consumeFromSnapshot({snapshot:firstA,code:first,credential:V2}),true);
 assert.equal(right.consumeFromSnapshot({snapshot:firstB,code:first,credential:V3}),false);
 assert.equal(right.consumeFromSnapshot({snapshot:secondB,code:second,credential:V3}),false);
 assert.deepEqual(credential(),{...V2,auth_epoch:1});
 assert.deepEqual(sessions(),[OTHER]);
 assert.equal(rows().filter(row=>row.used_at!==null).length,1);
 assert.equal(left.readRedeemSnapshot('old_snake',first),null);
 assert.equal(left.readRedeemSnapshot('old_snake','malformed'),null);
 assert.equal(left.readRedeemSnapshot('unknown',second),null);
 const fresh=right.readRedeemSnapshot('old_snake',second);
 assert.ok(fresh);
 assert.equal(right.consumeFromSnapshot({snapshot:fresh,code:second,credential:V3}),true);
 assert.deepEqual(credential(),{...V3,auth_epoch:2});
 assert.equal(rows().filter(row=>row.used_at!==null).length,2);
 assert.deepEqual({...db.prepare('SELECT balance,equipped FROM accounts WHERE id=1').get()},{balance:40,equipped:'mint'});
 assert.deepEqual({...db.prepare('SELECT * FROM ledger').get()},{account_id:1,delta:-60,item:'mint'});
 assert.deepEqual({...db.prepare('SELECT * FROM match_finals').get()},{id:'same-final',payload:'unchanged'});
});

test('rollback after code consumption or credential replacement preserves old verifier and every session',t=>{
 const {db,left,credential,sessions,rows}=fixture(t);
 const issued=prepare(left);left.issueFromVerifiedSnapshot(issued.args);
 const code=issued.codes[0];
 const snapshot=left.readRedeemSnapshot('old_snake',code);
 const args={snapshot,code,credential:V2};
 db.exec(`CREATE TRIGGER reject_verifier BEFORE UPDATE OF verifier ON accounts
   WHEN EXISTS(SELECT 1 FROM account_recovery_codes_v1 WHERE account_id=OLD.id AND used_at IS NOT NULL)
   BEGIN SELECT RAISE(ABORT,'synthetic_verifier_failure'); END;`);
 assert.throws(()=>left.consumeFromSnapshot(args),/synthetic_verifier_failure/);
 assert.ok(rows().every(row=>row.used_at===null));
 assert.deepEqual(credential(),{...V1,auth_epoch:0});
 assert.deepEqual(sessions(),[OWN,PEER,OTHER]);
 db.exec('DROP TRIGGER reject_verifier');
 db.exec(`CREATE TRIGGER reject_sessions AFTER DELETE ON sessions
   WHEN (SELECT auth_epoch FROM accounts WHERE id=OLD.account_id)>0
   BEGIN SELECT RAISE(ABORT,'synthetic_revoke_failure'); END;`);
 assert.throws(()=>left.consumeFromSnapshot(args),/synthetic_revoke_failure/);
 assert.ok(rows().every(row=>row.used_at===null));
 assert.deepEqual(credential(),{...V1,auth_epoch:0});
 assert.deepEqual(sessions(),[OWN,PEER,OTHER]);
 db.exec('DROP TRIGGER reject_sessions');
 assert.equal(left.consumeFromSnapshot(args),true);
 assert.deepEqual(credential(),{...V2,auth_epoch:1});
 assert.deepEqual(sessions(),[OTHER]);
});

test('rotation, logout and credential change fence stale issue and redeem preparations',t=>{
 const {db,left,right,addSession,setTime}=fixture(t);
 const old=prepare(left);left.issueFromVerifiedSnapshot(old.args);
 const rotate=prepare(right,PEER);
 const oldCode=old.codes[0],redeem=left.readRedeemSnapshot('old_snake',oldCode);
 db.prepare('DELETE FROM sessions WHERE token_digest=?').run(PEER);
 assert.equal(right.issueFromVerifiedSnapshot(rotate.args),null);
 const replacement=prepare(left);
 const stillApparent=prepare(left);
 assert.deepEqual(left.issueFromVerifiedSnapshot(replacement.args),{generation:2});
 assert.equal(left.consumeFromSnapshot({snapshot:redeem,code:oldCode,credential:V2}),false);
 assert.equal(left.issueFromVerifiedSnapshot(stillApparent.args),null);

 const reauth=prepare(left);
 const newCode=replacement.codes[0],newRedeem=right.readRedeemSnapshot('old_snake',newCode);
 db.exec('BEGIN IMMEDIATE; UPDATE accounts SET auth_epoch=auth_epoch+1 WHERE id=1; DELETE FROM sessions WHERE account_id=1; COMMIT;');
 assert.equal(left.issueFromVerifiedSnapshot(reauth.args),null);
 assert.equal(right.consumeFromSnapshot({snapshot:newRedeem,code:newCode,credential:V2}),false);

 addSession(OWN,1);
 const pending=prepare(left);
 const saved=right.readRedeemSnapshot('old_snake',newCode);
 assert.equal(right.consumeFromSnapshot({snapshot:saved,code:newCode,credential:V2}),true);
 assert.equal(left.issueFromVerifiedSnapshot(pending.args),null);

 addSession(OWN,1);
 const changed=prepare(left);
 db.prepare('UPDATE accounts SET verifier=? WHERE id=1').run(V3.verifier); // Credential equality is checked independently of epoch.
 assert.equal(left.issueFromVerifiedSnapshot(changed.args),null);
 const expired=prepare(left);
 setTime(1000);
 assert.equal(left.issueFromVerifiedSnapshot(expired.args),null);
});
