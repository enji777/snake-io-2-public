import test from 'node:test';
import assert from 'node:assert/strict';
import {makePostgresRecoveryRepository} from './recovery-postgres.mjs';
import {makeRecoveryService} from '../recovery-service.mjs';
import {PASSWORD_KDF} from '../password-kdf.mjs';
import {recoveryCodeDigest} from '../recovery-code.mjs';

const owner = '5f9fe0e0-f3a9-4ad9-977b-12cdc924fe83';
const otherOwner = '51514c4d-d474-4022-a5c6-4379321207de';
const session = 'b'.repeat(64), anotherSession = 'c'.repeat(64);
const code = '00000000-11111111-22222222-33333333', otherCode = 'a'.repeat(32);
const batch = Array.from({length:10}, (_, i) => i.toString(16).padStart(64,'0'));
const credential = Object.freeze({salt:'d'.repeat(32), verifier:'e'.repeat(128), password_kdf:PASSWORD_KDF});
const issueRow = {id:'123', salt:'a'.repeat(32), verifier:'1'.repeat(128), password_kdf:null, auth_epoch:'0', generation:'0'};
const redeemRow = {id:'123', name_key:'synthetic_user', auth_epoch:'8', generation:'2'};
const op = query => query.match(/snake_lab\.recovery_(\w+)_v1\(/)?.[1];
const result = (...rows) => ({rows, rowCount:rows.length});
const badResult = {name:'Error', message:'recovery_repository_unavailable'};

function harness(script, incarnation = owner) {
 const calls = [];
 const remaining = [...script];
 const execute = async (q, p) => {
  const name = op(q);
  calls.push({name, q, p});
  const step = remaining.shift();
  if (!step || name !== step[0] || p[0] !== incarnation) throw Error('fixture unexpectedly called');
  // Force suspension on the injected dependency, not just an async facade
  // over a synchronous return.
  await Promise.resolve();
  if (step[1] instanceof Error) throw step[1];
  return typeof step[1] === 'function' ? step[1]() : step[1];
 };
 return {
  calls, remaining, repo:makePostgresRecoveryRepository({ownerIncarnation:incarnation, execute}),
  assertDone() {
   assert.equal(remaining.length, 0);
   assert.ok(calls.every(({q,p}) => /^SELECT [\s\S]+\(\$1::uuid,/.test(q) && p[0] === incarnation));
  }
 };
}

test('constructs dormant adapter with one canonical immutable owner and no implicit I/O', async () => {
 const h = harness([]);
 assert.ok(Object.isFrozen(h.repo));
 for (const bad of [undefined, '', owner.toUpperCase(), owner+'\n','00000000-0000-0000-0000-000000000000']) {
  assert.throws(() => makePostgresRecoveryRepository({execute(){assert.fail('never called');},ownerIncarnation:bad}),
   /configuration_invalid/);
 }
 assert.throws(() => makePostgresRecoveryRepository({ownerIncarnation:owner}), /configuration_invalid/);
 assert.equal(await h.repo.readIssueSnapshot('X'.repeat(64)), null);
 assert.equal(await h.repo.readRedeemSnapshot('foo\n', code), null);
 assert.equal(await h.repo.readRedeemSnapshot('Valid_User', 'd'.repeat(64)), null);
 assert.equal(await h.repo.issueFromVerifiedSnapshot({sessionDigest:session,snapshot:{},digests:batch}), null);
 assert.equal(await h.repo.consumeFromSnapshot({snapshot:null,code,credential}), false);
 assert.deepEqual(h.calls, []);
});

test('issue verifies exact bound local snapshot, awaits commit, sends ten bytea digests only', async () => {
 let confirm;
 const receipt = new Promise(resolve => {confirm=resolve;});
 const h = harness([['issue_snapshot',result(issueRow)], ['issue', () => receipt]]);
 const foreign = harness([], otherOwner);
 const snapshot = await h.repo.readIssueSnapshot(session);
 assert.deepEqual(snapshot,{...issueRow,id:123,auth_epoch:0,generation:0});
 assert.ok(Object.isFrozen(snapshot));
 assert.equal(await h.repo.issueFromVerifiedSnapshot({sessionDigest:anotherSession,snapshot,digests:batch}), null);
 assert.equal(await h.repo.issueFromVerifiedSnapshot({sessionDigest:session,snapshot:{...snapshot},digests:batch}), null);
 assert.equal(await foreign.repo.issueFromVerifiedSnapshot({sessionDigest:session,snapshot,digests:batch}), null);
 for (const bad of [batch.slice(0,9), Array(10).fill(batch[0]), [...batch.slice(0,9),'q'.repeat(64)]]) {
  assert.equal(await h.repo.issueFromVerifiedSnapshot({sessionDigest:session,snapshot,digests:bad}), null);
 }
 let completed=false;
 const pending=h.repo.issueFromVerifiedSnapshot({sessionDigest:session,snapshot,digests:batch}).finally(()=>{completed=true;});
 await Promise.resolve();
 assert.equal(completed,false);
 assert.equal(await h.repo.issueFromVerifiedSnapshot({sessionDigest:session,snapshot,digests:batch}), null);
 confirm(result({generation:'1'}));
 assert.deepEqual(await pending,{generation:1});
 assert.deepEqual(h.calls[0].p,[owner,session]);
 assert.deepEqual(h.calls[1].p.slice(0,8),[owner,'123',session,'0','0',issueRow.salt,issueRow.verifier,null]);
 assert.match(h.calls[1].q,/\$9::bytea\[\]/);
 assert.deepEqual(h.calls[1].p[8].map(x=>Buffer.isBuffer(x)&&x.length===32&&x.toString('hex')),batch);
 h.assertDone();
});

test('denied issuance or uncertain receipt cannot retry a mutation using the same snapshot', async () => {
 const syntheticPrivate = Error('fake driver private detail emulating secret-bearing errors');
 const variants = [[result({generation:null}),null],[result({generation:'99'}),badResult],[syntheticPrivate,badResult]];
 for (const [response,expected] of variants) {
  const h=harness([['issue_snapshot',result(issueRow)],['issue',response]]);
  const snapshot=await h.repo.readIssueSnapshot(session);
  const input={sessionDigest:session,snapshot,digests:batch};
  if (expected===null) assert.equal(await h.repo.issueFromVerifiedSnapshot(input),null);
  else await assert.rejects(h.repo.issueFromVerifiedSnapshot(input),expected);
  assert.equal(await h.repo.issueFromVerifiedSnapshot(input),null);
  assert.equal(h.calls.length,2);
  h.assertDone();
 }
});

test('int8 boundary rejects invalid account/epoch/generation and mismatched row shape without adoption', async () => {
 for (const invalid of ['01','-1','9007199254740992',' 1','12x','1\n','+1',1,1n]) {
  for (const field of ['id','auth_epoch','generation']) {
   const h=harness([['issue_snapshot',result({...issueRow,[field]:invalid})]]);
   await assert.rejects(h.repo.readIssueSnapshot(session),badResult);
   h.assertDone();
  }
 }
 for(const invalid of [{...issueRow,id:'0'},{...issueRow,salt:15},{...issueRow,password_kdf:{}},
                       {...issueRow,extra:1}]) {
  const h=harness([['issue_snapshot',result(invalid)]]);
  await assert.rejects(h.repo.readIssueSnapshot(session),badResult);
  h.assertDone();
 }
 for(const invalid of [result(issueRow,issueRow),{rowCount:'1',rows:[issueRow]}, {rowCount:1,rows:[]}, null]) {
  const h=harness([['issue_snapshot',invalid]]);
  await assert.rejects(h.repo.readIssueSnapshot(session),badResult);
 }
 const limit='9007199254740991';
 const h=harness([['issue_snapshot',result({...issueRow,id:limit,auth_epoch:limit,generation:limit})]]);
 const snapshot=await h.repo.readIssueSnapshot(session);
 assert.equal(snapshot.id,Number.MAX_SAFE_INTEGER);
 assert.equal(await h.repo.issueFromVerifiedSnapshot({sessionDigest:session,snapshot,digests:batch}),null);
 h.assertDone();
});

test('valid-shaped misses take two statements and impossible bytes never authenticate', async () => {
 const missing=harness([['redeem_snapshot',result()],['code_ready',result({ready:false})]]);
 const wrong=harness([['redeem_snapshot',result(redeemRow)],['code_ready',result({ready:false})]]);
 assert.equal(await missing.repo.readRedeemSnapshot('Synthetic_User',code),null);
 assert.equal(await wrong.repo.readRedeemSnapshot('Synthetic_User',otherCode),null);
 assert.deepEqual(missing.calls.map(({q})=>q),wrong.calls.map(({q})=>q));
 assert.deepEqual(missing.calls[0].p,[owner,'synthetic_user']);
 assert.deepEqual(missing.calls[1].p,[owner,'0','0',Buffer.alloc(32)]);
 assert.deepEqual(wrong.calls[1].p,[owner,'123','2',Buffer.from(recoveryCodeDigest(123,2,otherCode),'hex')]);
 for (const [row,ready] of [[undefined,true],[redeemRow,'false'],[redeemRow,null]]) {
  const h=harness([['redeem_snapshot',row?result(row):result()],['code_ready',result({ready})]]);
  await assert.rejects(h.repo.readRedeemSnapshot('Synthetic_User',code),badResult);
 }
 const h=harness([['redeem_snapshot',result({...redeemRow,name_key:'another_user'})]]);
 await assert.rejects(h.repo.readRedeemSnapshot('Synthetic_User',code),badResult);
 h.assertDone();
});

test('consume requires exact backend-bound checked code, supported credential and one committed answer', async () => {
 const h=harness([['redeem_snapshot',result(redeemRow)],['code_ready',result({ready:true})],['consume',result({changed:true})]]);
 const snapshot=await h.repo.readRedeemSnapshot('Synthetic_User',code);
 assert.deepEqual(snapshot,{id:123,name_key:'synthetic_user',auth_epoch:8,generation:2});
 assert.ok(Object.isFrozen(snapshot));
 assert.equal(await h.repo.consumeFromSnapshot({snapshot,credential,code:otherCode}),false);
 assert.equal(await h.repo.consumeFromSnapshot({snapshot,credential,code:recoveryCodeDigest(123,2,code)}),false);
 assert.equal(await h.repo.consumeFromSnapshot({snapshot:{...snapshot},credential,code}),false);
 assert.equal(await h.repo.consumeFromSnapshot({snapshot,credential:{...credential,password_kdf:null},code}),false);
 assert.equal(await h.repo.consumeFromSnapshot({snapshot,credential:{...credential,salt:'D'.repeat(32)},code}),false);
 const foreign=harness([],otherOwner);
 assert.equal(await foreign.repo.consumeFromSnapshot({snapshot,credential,code}),false);
 const input={snapshot,credential,code:' 00000000111111112222222233333333 '};
 assert.deepEqual(await Promise.all([h.repo.consumeFromSnapshot(input),h.repo.consumeFromSnapshot(input)]),[true,false]);
 const digest=Buffer.from(recoveryCodeDigest(123,2,code),'hex');
 assert.deepEqual(h.calls[1].p,[owner,'123','2',digest]);
 assert.deepEqual(h.calls[2].p,[owner,'123','synthetic_user','8','2',digest,credential.salt,credential.verifier,PASSWORD_KDF]);
 assert.ok(h.calls.flatMap(({p})=>p).every(x=>x!==code && x!==input.code));
 h.assertDone();
});

test('consume false, malformed boolean and lost response remain fail-closed and single-shot', async () => {
 for (const [response,success] of [[result({changed:false}),false],
   [result({changed:'t'}),null],[new Error('fake error with internal value'),null]]) {
  const h=harness([['redeem_snapshot',result(redeemRow)],['code_ready',result({ready:true})],['consume',response]]);
  const snapshot=await h.repo.readRedeemSnapshot('Synthetic_User',code);
  const input={snapshot,code,credential};
  if (success===false) assert.equal(await h.repo.consumeFromSnapshot(input),false);
  else await assert.rejects(h.repo.consumeFromSnapshot(input),badResult);
  assert.equal(await h.repo.consumeFromSnapshot(input),false);
  assert.equal(h.calls.filter(c=>c.name==='consume').length,1);
 }
});

test('existing async service holds admission through normalized miss and one dummy credential derivation', async () => {
 const h=harness([['redeem_snapshot',result()],['code_ready',result({ready:false})]],otherOwner);
 let active=0,derive=0,release=0;
 const service=makeRecoveryService(h.repo,{
  tryAcquire(kind){assert.equal(kind,'redeem');active++;return ()=>{active--;release++;};},
  kdf:{async verifyPasswordRecord(){assert.fail('issue was not asked for');},
   async makePasswordRecord(p){assert.equal(active,1);assert.equal(p,'fake-test-only-password');derive++;return credential;}}
 });
 const denied=await service.redeem({username:'Synthetic_User',code,newPassword:'fake-test-only-password'});
 assert.deepEqual(denied,{status:'denied'});
 assert.deepEqual([active,derive,release],[0,1,1]);
 assert.equal(h.calls.length,2);
 h.assertDone();
});

test('owner policy denials use captured UUID only and no config-discovery or raw fallbacks', async () => {
 const h=harness([['issue_snapshot',result()],['redeem_snapshot',result()],['code_ready',result({ready:false})]],otherOwner);
 assert.equal(await h.repo.readIssueSnapshot(session),null);
 assert.equal(await h.repo.readRedeemSnapshot('Synthetic_User',code),null);
 for(const malformed of [null,undefined,[],'invalid']){
  assert.equal(await h.repo.issueFromVerifiedSnapshot(malformed),null);
  assert.equal(await h.repo.consumeFromSnapshot(malformed),false);
 }
 assert.deepEqual(h.calls.map(({name})=>name),['issue_snapshot','redeem_snapshot','code_ready']);
 assert.ok(h.calls.every(({p})=>p[0]===otherOwner));
 h.assertDone();
});

test('damaged or unsupported credential text uses one dummy verification and ordinary denial', async () => {
 for (const row of [null,{...issueRow,salt:'a'.repeat(31)+'\n'},{...issueRow,password_kdf:'other'}]) {
  const h=harness([['issue_snapshot',row?result(row):result()]]);
  let verified=0;
  const service=makeRecoveryService(h.repo,{
   tryAcquire(kind){assert.equal(kind,'issue');return ()=>{};},
   kdf:{async verifyPasswordRecord(p,r){assert.equal(p,'fake-test-only-password');assert.equal(r,null);verified++;return false;},
    async makePasswordRecord(){assert.fail('redeem was not asked for');}}
  });
  assert.deepEqual(await service.issue({sessionDigest:session,currentPassword:'fake-test-only-password'}),{status:'denied'});
  assert.equal(verified,1);
  assert.equal(h.calls.length,1);
  h.assertDone();
 }
});
