import test from 'node:test';
import assert from 'node:assert/strict';
import {scryptSync} from 'node:crypto';
import {PASSWORD_KDF,makePasswordRecord,sameVerifiedPassword,validLoginPassword,validNewPassword,validRegistrationPassword,verifyPasswordRecord} from './password-kdf.mjs';

test('versioned verifier reads untagged Node defaults and fails closed on malformed/unknown storage',async()=>{
 const password='legacy synthetic phase';
 const salt='179fe353cd49ea712b7a05f32610a6a4';
 const old={id:7,salt,verifier:scryptSync(password,Buffer.from(salt,'hex'),64).toString('hex'),password_kdf:null};
 const tagged={...old,password_kdf:PASSWORD_KDF};
 assert.equal(await verifyPasswordRecord(password,old),true);
 assert.equal(await verifyPasswordRecord(password,tagged),true);
 assert.equal(await verifyPasswordRecord(password,null),false);
 assert.equal(await verifyPasswordRecord(password,{...old,password_kdf:'unrecognized'}),false);
 assert.equal(await verifyPasswordRecord(password,{...old,verifier:'00'}),false);
 assert.equal(await verifyPasswordRecord(password,{...old,salt:'xx'.repeat(16)}),false);
 assert.equal(await verifyPasswordRecord('incorrect password input',tagged),false);
 assert.equal(sameVerifiedPassword(old,tagged),true);
 assert.equal(sameVerifiedPassword(tagged,old),false);
 assert.equal(sameVerifiedPassword(old,{...tagged,id:8}),false);
 assert.equal(sameVerifiedPassword(old,{...tagged,salt:'00'.repeat(16)}),false);
 assert.equal(sameVerifiedPassword(old,{...tagged,verifier:'00'.repeat(64)}),false);
 assert.equal(sameVerifiedPassword(old,null),false);
});

test('recovery replacement counts Unicode scalars and login keeps legacy lengths without truncation',async()=>{
 const emoji='🗝';
 for(const value of [emoji.repeat(6),'a'.repeat(129),'a'.repeat(256)]){
  assert.equal(validNewPassword(value),false);
  assert.equal(validLoginPassword(value),true);
 }
 for(const value of [emoji.repeat(12),emoji.repeat(64),'a'.repeat(12),'a'.repeat(128)]){
  assert.equal(validNewPassword(value),true);
  assert.equal(validLoginPassword(value),true);
 }
 assert.equal(validNewPassword('a'.repeat(128)+'b'),false);
 assert.equal(validNewPassword(emoji.repeat(65)),false);
 assert.equal(validLoginPassword(emoji.repeat(65)),false);
 assert.equal(validLoginPassword('a'.repeat(257)),false);
 assert.equal(validNewPassword('a'.repeat(12)+'\ud800'),false);
 const full=emoji.repeat(64),record=await makePasswordRecord(full);
 assert.equal(record.password_kdf,PASSWORD_KDF);
 assert.equal(await verifyPasswordRecord(full,record),true);
 assert.equal(await verifyPasswordRecord(emoji.repeat(63)+'🧩',record),false);
});

test('registration accepts six Unicode scalars but keeps the recovery and byte limits',()=>{
 const emoji='🗝';
 for(const value of ['abcde',emoji.repeat(5),'\ud800abcde','a'.repeat(129),emoji.repeat(65)]){
  assert.equal(validRegistrationPassword(value),false);
 }
 for(const value of ['Ab3-xQ',emoji.repeat(6),'a'.repeat(128),emoji.repeat(64)]){
  assert.equal(validRegistrationPassword(value),true);
  assert.equal(validLoginPassword(value),true);
 }
 assert.equal(validLoginPassword('abcde'),false);
 assert.equal(validNewPassword('Ab3-xQ'),false);
 assert.equal(validNewPassword('Ab3-xQ123456'),true);
});
