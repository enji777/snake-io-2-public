import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile,spawnSync} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {once} from 'node:events';
import {makePersistentStagingLab} from './persistent-lab.mjs';
import {digest} from './render.mjs';
import {mkdir,writeFile,readdir,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {promisify} from 'node:util';
const runFile=promisify(execFile);

const cli=fileURLToPath(new URL('./persistent-lab-backup-cli.mjs',import.meta.url));
const mark=dir=>writeFile(join(dir,'.snake-owned-stage-lab'),'snake-owned-stage-lab-v1\n',{mode:0o600});
const native=(...args)=>{
 const run=spawnSync(process.execPath,['--disable-warning=ExperimentalWarning',cli,...args],{encoding:'utf8',timeout:8000});
 assert.ifError(run.error);assert.equal(run.signal,null);
 return run;
};

test('backup CLI accepts explicit local operations only and failure does not echo the path',async t=>{
 const root=await mkdtemp(join(tmpdir(),'snake-stage-cli-test-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const help=native('--help');assert.equal(help.status,0);assert.match(help.stdout,/--owned-backup/);assert.match(help.stdout,/--owned-online-backup/);
 const usage=native('--owned-restore','missing','arguments');assert.equal(usage.status,2);
 const hidden=join(root,'local-path-must-not-be-printed');
 const failed=native('--owned-backup',hidden,join(root,'new.sqlite'));
 assert.equal(failed.status,1);
 assert.equal(JSON.parse(failed.stderr).ok,false);
 assert.doesNotMatch(failed.stderr,/local-path-must-not-be-printed/);
 assert.equal(failed.stdout,'');
 assert.deepEqual(await readdir(root),[]);
});

test('backup CLI publishes checksum summary and restores in a new private directory',async t=>{
 const root=await mkdtemp(join(tmpdir(),'snake-stage-cli-roundtrip-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const from=join(root,'source'),to=join(root,'target'),store=join(root,'store');
 for(const d of [from,to,store])await mkdir(d,{mode:0o700});
 await mark(from);await mark(to);
 const s=makePersistentStagingLab({directory:from,codeHash:digest('synthetic-stage-cli-code'),publicOrigin:'https://127.0.0.1:39155'});
 try{s.listen(0,'127.0.0.1');await once(s,'listening');}finally{await s.stop();}
 const checkpoint=join(store,'new.sqlite');
 const copied=native('--owned-backup',from,checkpoint);assert.equal(copied.status,0,copied.stderr);
 const envelope=JSON.parse(copied.stdout);
 const bytes=await readFile(checkpoint);
 assert.deepEqual(envelope,{ok:true,sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length});
 const restored=native('--owned-restore',checkpoint,envelope.sha256,to);
 assert.equal(restored.status,0,restored.stderr);
 assert.deepEqual(JSON.parse(restored.stdout),{ok:true,restored:true,sessionsRevoked:true});
 assert.equal((await readdir(to)).includes('snake-stage-lab.sqlite'),true);
});

test('explicit online CLI snapshots an owned running lab without stopping admission or overwriting files',async t=>{
 const root=await mkdtemp(join(tmpdir(),'snake-stage-online-cli-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const from=join(root,'source'),store=join(root,'store');
 for(const d of [from,store])await mkdir(d,{mode:0o700});
 await mark(from);
 const s=makePersistentStagingLab({directory:from,codeHash:digest('synthetic-stage-online-cli-code'),publicOrigin:'https://127.0.0.1:39155'});
 try{
  s.listen(0,'127.0.0.1');await once(s,'listening');
  const origin='http://127.0.0.1:'+s.address().port;
  const checkpoint=join(store,'new.sqlite');
  const live=await runFile(process.execPath,['--disable-warning=ExperimentalWarning',cli,'--owned-online-backup',from,checkpoint],{encoding:'utf8',timeout:8500});
  assert.equal(live.stderr,'');
  const envelope=JSON.parse(live.stdout);
  const bytes=await readFile(checkpoint);
  assert.equal(envelope.ok,true);
  assert.equal(envelope.mode,'online-local-snapshot');
  assert.equal(envelope.activeMatchesOmitted,0);
  assert.equal(envelope.sha256,createHash('sha256').update(bytes).digest('hex'));
  assert.equal(envelope.bytes,bytes.length);
  assert.ok(Number.isSafeInteger(envelope.elapsedMs)&&envelope.elapsedMs>=0);
  assert.equal((await fetch(origin+'/health',{signal:AbortSignal.timeout(2000)})).status,200);
  assert.equal(native('--owned-online-backup',from,checkpoint).status,1);
  assert.deepEqual(await readFile(checkpoint),bytes);
 }finally{await s.stop();}
});
