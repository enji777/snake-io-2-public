import assert from 'node:assert/strict';
import test from 'node:test';
import {emptyEvidence,reviewEvidence} from './release-evidence.mjs';
const a='a'.repeat(64),b='b'.repeat(64),c='c'.repeat(64);
const entry=(gate,scope,more={})=>({gate,scope,build:a,status:'pass',proof:b,...more});
const classify=(entries)=>reviewEvidence({...emptyEvidence(a),witnesses:entries},a);
const status=(record,key)=>record.gates.find(x=>x.gate===key).review;
test('cannot mistake emulation, application delay, or unreserved smoke for required physical/network/capacity scopes',()=>{
 const r=classify([entry('iphone-safari','emulated'),entry('network-n1','application-delay'),entry('reference-steady','unreserved-smoke')]);
 assert.equal(r.outcome,'hold');assert.equal(r.deploymentAuthorized,false);
 for(const gate of ['iphone-safari','network-n1','reference-steady'])assert.equal(status(r,gate),'scope-insufficient');
 assert.equal(status(r,'android-chrome'),'missing');
});
test('wrong build, unknown/duplicate gates and missing proof cannot promote a result',()=>{
 assert.equal(status(classify([entry('iphone-safari','actual-device',{build:c})]),'iphone-safari'),'stale-candidate');
 assert.throws(()=>classify([entry('iphone-safari','actual-device',{proof:null})]),/invalid_or_duplicate/);
 assert.throws(()=>classify([entry('ios-simulator','emulated')]),/invalid_or_duplicate/);
 assert.throws(()=>classify([entry('target-restore','authorized-target-rehearsal'),entry('target-restore','authorized-target-rehearsal')]),/invalid_or_duplicate/);
 assert.throws(()=>reviewEvidence(emptyEvidence(b),a),/invalid_or_different_candidate/);
});
test('even every declared pass requires independent human review and never authorizes deployment',()=>{
 const required=classify([]).gates;
 assert.equal(classify([]).outcome,'hold');
 const report=classify(required.map(({gate,requiredScope})=>entry(gate,requiredScope)));
 assert.equal(report.outcome,'human-review-required');
 assert.equal(report.proofContentsVerified,false);assert.equal(report.deploymentAuthorized,false);
 assert.equal(status(classify([entry('local-acceptance','local-candidate',{status:'partial',proof:null})]),'local-acceptance'),'partial');
});

test('actual CLI rejects unbounded or symlinked data and reports hold for a clean empty ledger',async()=>{
 const {mkdtemp,writeFile,symlink,rm}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const {spawnSync}=await import('node:child_process');
 const {fileURLToPath}=await import('node:url');
 const root=await mkdtemp(join(tmpdir(),'snake-test-evidence-'));
 const run=(file)=>spawnSync(process.execPath,[fileURLToPath(new URL('./release-evidence.mjs',import.meta.url)),'--verify',a,file],
  {encoding:'utf8',timeout:4000});
 try{
  const path=join(root,'local.json'),link=join(root,'link.json'),tooBig=join(root,'oversize.json');
  await writeFile(path,JSON.stringify(emptyEvidence(a)));
  await symlink(path,link);await writeFile(tooBig,' '.repeat(16*1024+1));
  const ok=run(path);
  assert.equal(ok.status,1);assert.equal(JSON.parse(ok.stdout).outcome,'hold');
  for(const name of [link,tooBig]){
   const bad=run(name);
   assert.equal(bad.status,2);assert.equal(bad.stdout,'');
   assert.doesNotMatch(bad.stderr,/snake-test-evidence-/);
  }
 }finally{await rm(root,{force:true,recursive:true});}
});

async function proofFixture(t){
 const {createHash}=await import('node:crypto');
 const {mkdir,mkdtemp,writeFile,symlink,rm}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const {spawnSync}=await import('node:child_process');
 const {fileURLToPath}=await import('node:url');
 const root=await mkdtemp(join(tmpdir(),'snake-test-proof-files-'));
 t.after(()=>rm(root,{force:true,recursive:true}));
 const directory=join(root,'proofs'),evidence=join(root,'evidence.json');
 await mkdir(directory,{mode:0o700});
 const make=async (gate,scope,more={})=>{
  const bytes=Buffer.from('Independently reviewed synthetic receipt: '+gate+'\n');
  const proof=createHash('sha256').update(bytes).digest('hex');
  const path=join(directory,proof+'.txt');
  await writeFile(path,bytes,{mode:0o600});
  return {path,row:entry(gate,scope,{proof,...more})};
 };
 const run=async (witnesses,directoryArg=directory)=>{
  await writeFile(evidence,JSON.stringify({...emptyEvidence(a),witnesses}),{mode:0o600});
  return spawnSync(process.execPath,[fileURLToPath(new URL('./release-evidence.mjs',import.meta.url)),
   '--verify-proof-dir',a,evidence,directoryArg],{encoding:'utf8',timeout:4000});
 };
 return {make,run,root,directory,join,writeFile,symlink,rm};
}
const gateRow=(record,gate)=>record.gates.find(x=>x.gate===gate);

test('artifact mode matches every exact receipt but requires review and never authorizes release',async t=>{
 const fixture=await proofFixture(t);
 const required=classify([]).gates;
 const rows=await Promise.all(required.map(({gate,requiredScope})=>fixture.make(gate,requiredScope)));
 const result=await fixture.run(rows.map(x=>x.row));
 assert.equal(result.status,0,result.stderr);
 const report=JSON.parse(result.stdout);
 assert.equal(report.outcome,'human-review-required');
 assert.equal(report.artifactDigestsVerified,true);
 assert.equal(report.proofContentsVerified,false);
 assert.equal(report.deploymentAuthorized,false);
 for(const {gate} of required){
  assert.equal(gateRow(report,gate).review,'declared-pass');
  assert.equal(gateRow(report,gate).artifact,'matched');
 }
 assert.doesNotMatch(result.stdout,/Independently reviewed synthetic receipt|snake-test-proof-files-/);
});

test('artifact mode holds on missing, changed, symlink, oversized and empty receipts',async t=>{
 const fixture=await proofFixture(t);
 const changed=await fixture.make('iphone-safari','actual-device');
 const missing=await fixture.make('android-chrome','actual-device');
 const link=await fixture.make('macos-safari','actual-device');
 const oversized=await fixture.make('desktop-matrix','actual-device');
 const empty=await fixture.make('local-acceptance','local-candidate');
 await fixture.writeFile(changed.path,'A different sanitized synthetic receipt\n');
 await fixture.rm(missing.path);
 const realTwin=fixture.join(fixture.root,'retained-synthetic-receipt.txt');
 const {rename}=await import('node:fs/promises');
 await rename(link.path,realTwin);
 await fixture.symlink(realTwin,link.path);
 await fixture.writeFile(oversized.path,Buffer.alloc(1024*1024+1,0x78));
 await fixture.writeFile(empty.path,'');
 const result=await fixture.run([changed,missing,link,oversized,empty].map(x=>x.row));
 assert.equal(result.status,1,result.stderr);
 const report=JSON.parse(result.stdout);
 assert.equal(report.outcome,'hold');
 assert.equal(report.artifactDigestsVerified,false);
 for(const [witness,artifact] of [[changed,'digest-mismatch'],[missing,'missing'],[link,'invalid'],[oversized,'invalid'],[empty,'invalid']]){
  assert.equal(gateRow(report,witness.row.gate).review,'proof-artifact-unverified');
  assert.equal(gateRow(report,witness.row.gate).artifact,artifact);
 }
 assert.doesNotMatch(result.stdout+result.stderr,/sanitized synthetic receipt|snake-test-proof-files-/);
});

test('artifact mode does not read wrong-candidate, insufficient-scope or partial receipts; invalid directory is an error',async t=>{
 const fixture=await proofFixture(t);
 const wrong=await fixture.make('iphone-safari','actual-device',{build:c});
 const scope=await fixture.make('android-chrome','emulated');
 const partial=await fixture.make('reference-soak','reserved-reference',{status:'partial'});
 const rows=[wrong,scope,partial].map(x=>x.row);
 for(const {path} of [wrong,scope,partial])await fixture.rm(path);
 const result=await fixture.run(rows);
 assert.equal(result.status,1,result.stderr);
 const report=JSON.parse(result.stdout);
 assert.equal(report.artifactDigestsVerified,false);
 for(const [row,review] of [[wrong,'stale-candidate'],[scope,'scope-insufficient'],[partial,'partial']]){
  const gate=gateRow(report,row.row.gate);
  assert.equal(gate.review,review);
  assert.ok(!['matched','missing','invalid','digest-mismatch'].includes(gate.artifact),JSON.stringify(gate));
 }
 const directLink=fixture.join(fixture.root,'proof-dir-link');
 await fixture.symlink(fixture.directory,directLink,'dir');
 for(const bad of [directLink,fixture.join(fixture.root,'missing-dir')]){
  const failure=await fixture.run([],bad);
  assert.equal(failure.status,2);
  assert.equal(failure.stdout,'');
  assert.doesNotMatch(failure.stderr,/snake-test-proof-files-/);
 }
});
