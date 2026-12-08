import test from 'node:test';
import assert from 'node:assert/strict';
import {makeAccountExportProjector} from './account-export-projection.mjs';
import {makeAccountExportReauth} from './account-export-reauth.mjs';

const purpose='own-account-export-v1';
const owner='9007199254740991',other='9007199254740990';
const instant=Date.parse('2026-03-01T10:00:00Z');
const ref=()=>Object.freeze(Object.create(null));

function fixture({inspect,current,ttlMs=600,capacity=2}={}){
 let time=instant;
 const a=ref(),b=ref(),bindings=new Map([[a,owner],[b,other]]),verdicts=new Map();
 function makeVerdict(sessionRef=a, fields={}){
  const verdictRef=ref();
  verdicts.set(verdictRef,{purpose,sessionRef,subject:bindings.get(sessionRef),reauthenticatedAt:time,...fields});
  return verdictRef;
 }
 const now=()=>time;
 const bridge=makeAccountExportReauth({now,ttlMs,capacity,
  inspectKdfVerdict:input=>inspect?inspect(input,verdicts):verdicts.get(input.verdictRef),
  currentSession:input=>current?current(input,bindings):bindings.has(input.sessionRef)?
   {sessionRef:input.sessionRef,subject:bindings.get(input.sessionRef)}:null});
 return {now,a,b,bridge,makeVerdict,bindings,verdicts,setTime:t=>{time=t;},
  issue:(verdictRef,sessionRef=a)=>bridge.issue({sessionRef,verdictRef}),
  read:(proof,sessionRef=a,forPurpose=purpose)=>bridge.readGrant({sessionRef,proof,purpose:forPurpose})};
}

test('connects once to the existing own-only projection without adding an HTTP surface',()=>{
 const x=fixture(),v=x.makeVerdict(),proof=x.issue(v);
 assert.ok(proof);
 assert.equal(JSON.stringify(proof),'{}');
 assert.equal(Object.isFrozen(proof),true);
 assert.equal(x.issue(v),null);
 const snapshot={owner,asOf:instant,profile:{owner,name:'Own_1',balance:100,equipped:null},
  inventory:[],history:{coverage:'recent',limit:20,rows:[]}};
 const project=makeAccountExportProjector({readGrant:x.bridge.readGrant,now:x.now});
 const result=project({sessionRef:x.a,proof,snapshot});
 assert.deepEqual(result.profile,{name:'Own_1',balance:100,equipped:null});
 assert.deepEqual(result.settledMatchHistory,{coverage:'recent',limit:20,rows:[]});
 assert.ok(!JSON.stringify(result).includes(owner));
 assert.throws(()=>project({sessionRef:x.a,proof,snapshot}),/^Error: account_export_unavailable$/);
});

test('rejects purpose, forged references, cross-session issuance, handles and even same-owner replacement sessions',()=>{
 const x=fixture(),v=x.makeVerdict();
 assert.equal(x.bridge.issue({sessionRef:x.a,verdictRef:v,accepted:true}),null);
 assert.equal(x.issue(ref()),null);
 assert.equal(x.issue(v,x.b),null);
 const proof=x.issue(v);
 assert.ok(proof);
 assert.equal(x.read(JSON.parse(JSON.stringify(proof))),null);
 assert.equal(x.read(proof,x.a,'account-deletion'),null);
 assert.equal(x.read(proof,x.b),null);
 const replacement=ref();
 x.bindings.set(replacement,owner);
 assert.equal(x.read(proof,replacement),null);
 assert.deepEqual(x.read(proof),{purpose,sessionRef:x.a,subject:owner,reauthenticatedAt:instant,expiresAt:instant+600});
 assert.equal(x.read(proof),null);
});

test('refuses replay of the same stable verdict after consumption and expiry',()=>{
 const x=fixture(),v=x.makeVerdict(),proof=x.issue(v);
 assert.ok(x.read(proof));
 assert.equal(x.issue(v),null);
 const v2=x.makeVerdict(),proof2=x.issue(v2);
 x.setTime(instant+600);
 assert.equal(x.read(proof2),null);
 assert.equal(x.issue(v2),null);
 assert.ok(x.issue(x.makeVerdict()));
});

test('uses verdict-time TTL, checks exact expiry, sweeps bounded capacity with no timers',()=>{
 const x=fixture({capacity:1}),v=x.makeVerdict();
 x.setTime(instant+590);
 const handle=x.issue(v);
 assert.ok(handle);
 const second=x.makeVerdict();
 assert.equal(x.issue(second),null);
 x.setTime(instant+600);
 assert.equal(x.bridge.sweep(),true);
 assert.equal(x.read(handle),null);
 assert.ok(x.issue(second));
 assert.equal(x.issue(x.makeVerdict()),null);
});

test('refuses unchecked owner, revoked original session, or different current owner on the matching lookup',()=>{
 const x=fixture(),wrong=x.makeVerdict(x.a,{subject:other});
 assert.equal(x.issue(wrong),null);
 const revoked=x.issue(x.makeVerdict());
 x.bindings.delete(x.a);
 assert.equal(x.read(revoked),null);
 x.bindings.set(x.a,owner);
 assert.equal(x.read(revoked),null);
 const changed=x.issue(x.makeVerdict());
 x.bindings.set(x.a,other);
 assert.equal(x.read(changed),null);
 x.bindings.set(x.a,owner);
 assert.equal(x.read(changed),null);
});

test('malformed, future, stale, async or dynamic verdicts are not trusted as a KDF pass',()=>{
 const x=fixture();
 for(const fields of [{purpose:'other'}, {subject:1}, {subject:'01'}, {subject:'9007199254740992'},
   {reauthenticatedAt:instant+1}, {reauthenticatedAt:instant-600}, {sessionRef:x.b}, {password:'unused'}])
  assert.equal(x.issue(x.makeVerdict(x.a,fields)),null);
 const asyncVerdict=fixture({inspect:async()=>{throw new Error('confidential adapter details');}});
 assert.equal(asyncVerdict.issue(asyncVerdict.makeVerdict()),null);
 const getter=fixture({current:({sessionRef})=>({sessionRef,get subject(){throw new Error('adapter getter');}})});
 assert.equal(getter.issue(getter.makeVerdict()),null);
 const proxy=fixture({inspect:(req,verdicts)=>new Proxy(verdicts.get(req.verdictRef),{})});
 assert.equal(proxy.issue(proxy.makeVerdict()),null);
});

test('clock regression and expiry during a trusted synchronous adapter callback fail closed',()=>{
 const x=fixture();
 const handle=x.issue(x.makeVerdict());
 x.setTime(instant-1);
 assert.equal(x.read(handle),null);
 assert.equal(x.bridge.sweep(),null);
 x.setTime(instant+599);
 assert.ok(x.read(handle));
 let move=false;
 const y=fixture({current:({sessionRef},bySession)=>{
  if(move)y.setTime(instant+600);
  return {sessionRef,subject:bySession.get(sessionRef)};
 }});
 const expiresDuringConsume=y.issue(y.makeVerdict());
 move=true;
 assert.equal(y.read(expiresDuringConsume),null);
 const z=fixture({inspect:(req,verdicts)=>{z.setTime(instant+600);return verdicts.get(req.verdictRef);}});
 assert.equal(z.issue(z.makeVerdict()),null);
});

test('prevents reentrant issue/consume from changing the one-use registry during validation',()=>{
 let reenter=false;
 const x=fixture({current:({sessionRef},bySession)=>{
  if(reenter){
   assert.equal(x.issue(x.makeVerdict()),null);
   assert.equal(x.bridge.sweep(),null);
  }
  return {sessionRef,subject:bySession.get(sessionRef)};
 }});
 const proof=x.issue(x.makeVerdict());
 reenter=true;
 assert.ok(x.read(proof));
 assert.equal(x.read(proof),null);
});

test('malformed factory settings fail with one static error',()=>{
 for(const patch of [{ttlMs:300_001},{ttlMs:0},{capacity:257},{capacity:0},{capacity:1.2},{inspectKdfVerdict:null}]){
  assert.throws(()=>makeAccountExportReauth({inspectKdfVerdict(){},currentSession(){},...patch}),
   /^Error: account_export_reauth_unavailable$/);
 }
});
