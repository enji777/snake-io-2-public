import {canonicalRecoveryCode,generateRecoveryCodes,recoveryCodeDigest} from './recovery-code.mjs';
import {makePasswordRecord,validLoginPassword,validNewPassword,verifyPasswordRecord} from './password-kdf.mjs';

const MAX_INT=Number.MAX_SAFE_INTEGER;
const sessionHash=value=>typeof value==='string'&&value.length===64&&!/[^0-9a-f]/.test(value);
const boundedPassword=value=>typeof value==='string'&&value.length<=256;
const accountName=value=>typeof value==='string'&&value.length>=3&&value.length<=24&&!/[^A-Za-z0-9_]/.test(value);
const result=status=>({status});
const defaultKdf=Object.freeze({makePasswordRecord,verifyPasswordRecord});

// Internal composition only. tryAcquire borrows from the same existing auth
// admission budget, synchronously returning a release callback or null.
// Injected KDF operations are for trusted testing; never accept them from a request.
export function makeRecoveryService(repository,{tryAcquire,kdf=defaultKdf}={}){
 if(typeof tryAcquire!=='function'||typeof kdf?.verifyPasswordRecord!=='function'||typeof kdf?.makePasswordRecord!=='function'||
   ['readIssueSnapshot','issueFromVerifiedSnapshot','readRedeemSnapshot','consumeFromSnapshot'].some(name=>typeof repository?.[name]!=='function'))
  throw Error('recovery_service_configuration_invalid');

 async function admitted(operation,work){
  try{
   const release=tryAcquire(operation);
   if(release===null)return result('busy');
   if(typeof release!=='function')throw Error('recovery_invalid_admission');
   try{return await work();}
   finally{release();}
  }catch{
   // SQL/crypto failures may carry sensitive internals. No raw error or cause
   // escapes this boundary; consumption with missing response is not retry-safe.
   throw Error('recovery_service_unavailable');
  }
 }

 async function issue(input){
  if(!input||typeof input!=='object'||Array.isArray(input))return result('invalid');
  const {sessionDigest,currentPassword}=input;
  if(!sessionHash(sessionDigest)||!boundedPassword(currentPassword)||!validLoginPassword(currentPassword))return result('invalid');
  return admitted('issue',async()=>{
   const snapshot=await repository.readIssueSnapshot(sessionDigest);
   // One real/dummy verification for every admitted valid-shape issue attempt.
   const verified=await kdf.verifyPasswordRecord(currentPassword,snapshot??null);
   if(verified!==true||!snapshot||!Number.isSafeInteger(snapshot.generation)||
     snapshot.generation<0||snapshot.generation>=MAX_INT)return result('denied');
   const generation=snapshot.generation+1;
   const codes=generateRecoveryCodes();
   const digests=codes.map(code=>recoveryCodeDigest(snapshot.id,generation,code));
   if(digests.includes(null))throw Error('recovery_invalid_snapshot');
   const committed=await repository.issueFromVerifiedSnapshot({sessionDigest,snapshot,digests});
   if(!committed)return result('denied');
   if(committed.generation!==generation)throw Error('recovery_unexpected_generation');
   return {status:'issued',generation,codes};
  });
 }

 async function redeem(input){
  if(!input||typeof input!=='object'||Array.isArray(input))return result('invalid');
  const {username,code,newPassword}=input;
  const canonical=canonicalRecoveryCode(code);
  if(!accountName(username)||!canonical||!boundedPassword(newPassword)||!validNewPassword(newPassword))return result('invalid');
  return admitted('redeem',async()=>{
   const snapshot=await repository.readRedeemSnapshot(username.toLowerCase(),canonical);
   // Same derivation for known, missing, wrong-code and already-used cases.
   const credential=await kdf.makePasswordRecord(newPassword);
   if(!snapshot)return result('denied');
   const committed=await repository.consumeFromSnapshot({snapshot,code:canonical,credential});
   return result(committed===true?'changed':'denied');
  });
 }

 return {issue,redeem};
}
