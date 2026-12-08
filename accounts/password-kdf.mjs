import {randomBytes,scrypt as cbScrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';

const scrypt=promisify(cbScrypt);
const SALT_BYTES=16;
const KEY_BYTES=64;
// The exact pre-versioning Node.js scrypt defaults. Raising the work factor
// (or switching algorithms) needs measured concurrency/memory and a new tag.
const OPTIONS=Object.freeze({N:16384,r:8,p:1,maxmem:32*1024*1024});
export const PASSWORD_KDF='scrypt-v1:n=16384,r=8,p=1,dk=64,salt=16';
const lowercaseHex=(value,bytes)=>typeof value==='string'&&value.length===2*bytes&&/^[a-f0-9]+$/.test(value);
const derive=(password,salt)=>scrypt(password,Buffer.from(salt,'hex'),KEY_BYTES,OPTIONS);
const dummySalt=randomBytes(SALT_BYTES).toString('hex');
const dummyVerifier=randomBytes(KEY_BYTES);

function validNewPasswordLength(value,minimum){
 if(!validLoginPassword(value)||!value.isWellFormed())return false;
 const length=[...value].length;
 return length>=minimum&&length<=128;
}
export function validRegistrationPassword(value){
 return validNewPasswordLength(value,6);
}
export function validNewPassword(value){
 // Recovery replacement keeps its separate minimum.
 return validNewPasswordLength(value,12);
}
export function validLoginPassword(value){
 // Keep the legacy shape and UTF-8 byte limit while accepting new short
 // registration passwords. Registration counts scalars, not UTF-16 units.
 return typeof value==='string'&&value.length>=6&&Buffer.byteLength(value)<=256;
}
export async function makePasswordRecord(password){
 const salt=randomBytes(SALT_BYTES).toString('hex'),computed=await derive(password,salt);
 try{return {salt,verifier:computed.toString('hex'),password_kdf:PASSWORD_KDF};}
 finally{computed.fill(0);}
}
export async function verifyPasswordRecord(password,row){
 const usable=row&&(row.password_kdf===null||row.password_kdf===PASSWORD_KDF)&&
  lowercaseHex(row.salt,SALT_BYTES)&&lowercaseHex(row.verifier,KEY_BYTES);
 // Unknown account, unknown KDF and damaged verifier all take a bounded dummy path.
 const expected=usable?Buffer.from(row.verifier,'hex'):dummyVerifier;
 const computed=await derive(password,usable?row.salt:dummySalt);
 try{const same=timingSafeEqual(computed,expected);return Boolean(usable&&same);}
 finally{computed.fill(0);if(usable)expected.fill(0);}
}
export function sameVerifiedPassword(snapshot,current){
 return Boolean(current&&snapshot.id===current.id&&snapshot.salt===current.salt&&
  snapshot.verifier===current.verifier&&(snapshot.password_kdf===current.password_kdf||
   (snapshot.password_kdf===null&&current.password_kdf===PASSWORD_KDF)));
}
