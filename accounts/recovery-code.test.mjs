import test from 'node:test';
import assert from 'node:assert/strict';
import {RECOVERY_CODE_COUNT,canonicalRecoveryCode,generateRecoveryCodes,recoveryCodeDigest} from './recovery-code.mjs';

// Fixed, public synthetic fixtures. Never print a generated value.
const hex='11112222333344445555666677778888';
const grouped='11112222-33334444-55556666-77778888';
const mixed='A1b2c3D4-E5F6A7b8-C9a0b1c2-D3E4F5a6';

test('returns ten distinct readable 16-byte CSPRNG codes per batch',()=>{
 const first=generateRecoveryCodes(),second=generateRecoveryCodes();
 assert.equal(RECOVERY_CODE_COUNT,10);
 assert.equal(first.length,10);
 assert.equal(second.length,10);
 assert.equal(new Set(first).size,10);
 assert.equal(new Set(second).size,10);
 assert.equal(new Set([...first,...second]).size,20);
 for(const code of [...first,...second]){
  assert.ok(/^[A-F0-9]{8}(?:-[A-F0-9]{8}){3}$/.test(code));
  assert.equal(Buffer.from(canonicalRecoveryCode(code),'hex').length,16);
 }
 assert.equal(new Set(first.map(code=>recoveryCodeDigest(123,1,code))).size,10);
});

test('canonical accepts only exact ASCII shapes, uppercase/lowercase and bounded edge spaces',()=>{
 assert.equal(canonicalRecoveryCode(hex),hex);
 assert.equal(canonicalRecoveryCode(grouped),hex);
 assert.equal(canonicalRecoveryCode('    '+grouped+'    '),hex);
 assert.equal(canonicalRecoveryCode(mixed),'a1b2c3d4e5f6a7b8c9a0b1c2d3e4f5a6');
 const invalid=[null,undefined,123,123n,true,{toString(){assert.fail('never coerce values');}},[grouped],
  '',hex.slice(1),hex+'0',' '+grouped+' '.repeat(8),hex+'\n','\t'+hex,hex+'\r',
  grouped.replace('-','—'),grouped.replace('1','１'),grouped.replace('-',' '),
  grouped.replace('-','--'),grouped.replace('-',''),'-'+hex,hex+'-',
  hex.replace('1','G'),hex.replace('1','\u0000'),' '.repeat(10000)+hex];
 for(const input of invalid)assert.equal(canonicalRecoveryCode(input),null);
});

test('digest wire format matches fixed synthetic vector and binds account/generation',()=>{
 const digest=recoveryCodeDigest(123,7,hex);
 assert.equal(digest,'dc3511e66145691d401880daa590c2de0ae7793fbbbba67e77775733b54b83f4');
 assert.equal(recoveryCodeDigest(123,7,grouped),digest);
 assert.notEqual(recoveryCodeDigest(123,8,hex),digest);
 assert.notEqual(recoveryCodeDigest(124,7,hex),digest);
 assert.notEqual(recoveryCodeDigest(7,123,hex),digest);
 assert.notEqual(recoveryCodeDigest(123,7,hex.slice(0,-1)+'9'),digest);
 assert.match(recoveryCodeDigest(Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER,hex),/^[a-f0-9]{64}$/);
 for(const bad of [null,undefined,'1',1n,0,-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1]){
  assert.equal(recoveryCodeDigest(bad,7,hex),null);
  assert.equal(recoveryCodeDigest(123,bad,hex),null);
 }
 assert.equal(recoveryCodeDigest(123,7,hex+'\n'),null);
});
