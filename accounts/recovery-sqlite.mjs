import {RECOVERY_CODE_COUNT,recoveryCodeDigest} from './recovery-code.mjs';
import {PASSWORD_KDF,sameVerifiedPassword} from './password-kdf.mjs';

const MAX_INT=Number.MAX_SAFE_INTEGER;
const positive=value=>Number.isSafeInteger(value)&&value>0;
const hex=(value,length)=>typeof value==='string'&&value.length===length&&/^[a-f0-9]+$/.test(value);
const validNewCredential=record=>record&&record.password_kdf===PASSWORD_KDF&&hex(record.salt,32)&&hex(record.verifier,128);

// Trusted internal helper only. The caller must rate-limit, verify the existing
// password before issuance, and derive the new password verifier before redeeming.
// No KDF or network work may run inside these synchronous write transactions.
export function makeSQLiteRecoveryRepository(db,{now=Date.now}={}){
 const clock=()=>{
  const at=now();
  if(!Number.isSafeInteger(at)||at<0)throw Error('recovery_clock_invalid');
  return at;
 };
 const txn=fn=>{
  db.exec('BEGIN IMMEDIATE');
  try{const result=fn();db.exec('COMMIT');return result;}
  catch(error){db.exec('ROLLBACK');throw error;}
 };
 if(db.prepare('PRAGMA foreign_keys').get().foreign_keys!==1)throw Error('recovery_foreign_keys_required');
 // Refuse to create an apparently valid recovery store on an incompatible base.
 db.prepare('SELECT id,name_key,salt,verifier,password_kdf,auth_epoch FROM accounts LIMIT 0');
 db.prepare('SELECT account_id,token_digest,expires_at FROM sessions LIMIT 0');
 txn(()=>db.exec(`
   CREATE TABLE IF NOT EXISTS account_recovery_v1(
    account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    generation INTEGER NOT NULL CHECK(generation BETWEEN 1 AND 9007199254740991),
    UNIQUE(account_id,generation)
   ) STRICT;
   CREATE TABLE IF NOT EXISTS account_recovery_codes_v1(
    account_id INTEGER NOT NULL,
    generation INTEGER NOT NULL,
    digest TEXT NOT NULL CHECK(length(digest)=64 AND digest NOT GLOB '*[^0-9a-f]*'),
    used_at INTEGER CHECK(used_at BETWEEN 0 AND 9007199254740991),
    PRIMARY KEY(account_id,generation,digest),
    FOREIGN KEY(account_id,generation) REFERENCES account_recovery_v1(account_id,generation) ON DELETE CASCADE
   ) STRICT, WITHOUT ROWID;
 `));
 const issueSnapshot=db.prepare(`SELECT a.id,a.salt,a.verifier,a.password_kdf,a.auth_epoch,
  coalesce(r.generation,0) AS generation
  FROM sessions s JOIN accounts a ON a.id=s.account_id
  LEFT JOIN account_recovery_v1 r ON r.account_id=a.id
  WHERE s.token_digest=? AND s.expires_at>?`);
 const forLogin=db.prepare(`SELECT a.id,a.name_key,a.auth_epoch,r.generation
  FROM accounts a JOIN account_recovery_v1 r ON r.account_id=a.id WHERE a.name_key=?`);
 const deleteCodes=db.prepare('DELETE FROM account_recovery_codes_v1 WHERE account_id=?');
 const setGeneration=db.prepare(`INSERT INTO account_recovery_v1(account_id,generation) VALUES(?,?)
  ON CONFLICT(account_id) DO UPDATE SET generation=excluded.generation`);
 const addCode=db.prepare('INSERT INTO account_recovery_codes_v1(account_id,generation,digest) VALUES(?,?,?)');
 const lookupCode=db.prepare(`SELECT 1 FROM account_recovery_codes_v1
  WHERE account_id=? AND generation=? AND digest=? AND used_at IS NULL`);
 const useCode=db.prepare(`UPDATE account_recovery_codes_v1 SET used_at=?
  WHERE account_id=? AND generation=? AND digest=? AND used_at IS NULL`);
 const replaceCredential=db.prepare(`UPDATE accounts SET salt=?,verifier=?,password_kdf=?,auth_epoch=auth_epoch+1
  WHERE id=? AND auth_epoch=?`);
 const deleteSessions=db.prepare('DELETE FROM sessions WHERE account_id=?');
 const goodName=value=>typeof value==='string'&&value.length>=3&&value.length<=24&&!/[^a-zA-Z0-9_]/.test(value);
 const issueBindings=new WeakMap(),redeemBindings=new WeakMap();

 function readIssueSnapshot(sessionDigest){
  if(!hex(sessionDigest,64))return null;
  const current=issueSnapshot.get(sessionDigest,clock());
  if(!current)return null;
  issueBindings.set(current,sessionDigest);
  return Object.freeze(current);
 }

 function issueFromVerifiedSnapshot({sessionDigest,snapshot,digests}={}){
  if(!hex(sessionDigest,64)||issueBindings.get(snapshot)!==sessionDigest||
    !Array.isArray(digests)||digests.length!==RECOVERY_CODE_COUNT)return null;
  const batch=[...digests];
  if(batch.some(value=>!hex(value,64))||new Set(batch).size!==RECOVERY_CODE_COUNT)return null;
  return txn(()=>{
   const current=issueSnapshot.get(sessionDigest,clock());
   if(!sameVerifiedPassword(snapshot,current)||current.auth_epoch!==snapshot.auth_epoch||
     current.generation!==snapshot.generation||current.generation>=MAX_INT)return null;
   const generation=current.generation+1;
   deleteCodes.run(current.id);
   setGeneration.run(current.id,generation);
   for(const digest of batch)addCode.run(current.id,generation,digest);
   return {generation};
  });
 }

 function readRedeemSnapshot(name,code){
  if(!goodName(name))return null;
  const current=forLogin.get(name.toLowerCase());
  if(!current)return null;
  const digest=recoveryCodeDigest(current.id,current.generation,code);
  if(!digest||!lookupCode.get(current.id,current.generation,digest))return null;
  redeemBindings.set(current,digest);
  return Object.freeze(current);
 }

 function consumeFromSnapshot({snapshot,code,credential}={}){
  if(!snapshot||!goodName(snapshot.name_key)||!positive(snapshot.id)||!positive(snapshot.generation)||!validNewCredential(credential))return false;
  const digest=recoveryCodeDigest(snapshot.id,snapshot.generation,code);
  if(!digest||redeemBindings.get(snapshot)!==digest)return false;
  return txn(()=>{
   const current=forLogin.get(snapshot.name_key);
   if(!current||current.id!==snapshot.id||current.generation!==snapshot.generation||
     current.auth_epoch!==snapshot.auth_epoch||current.auth_epoch>=MAX_INT)return false;
   if(useCode.run(clock(),current.id,current.generation,digest).changes!==1)return false;
   if(replaceCredential.run(credential.salt,credential.verifier,credential.password_kdf,current.id,current.auth_epoch).changes!==1)
    throw Error('recovery_credential_update_conflict');
   deleteSessions.run(current.id);
   return true;
  });
 }

 return {readIssueSnapshot,issueFromVerifiedSnapshot,readRedeemSnapshot,consumeFromSnapshot};
}
