import {test} from 'node:test';
import assert from 'node:assert/strict';
import {appendFileSync,chmodSync,existsSync,mkdtempSync,readFileSync,readdirSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {makeOwnedTimingRing} from '../../online/owned-timing.mjs';
import {makeTimingPageCollector} from './timing-pages.mjs';
import {makeTimingSpool,verifyTimingSpool} from './timing-spool.mjs';

const row=n=>[n,40000*n,50,100,10,20,30,3,12];
const ringRow=n=>row(n).slice(1);
function directory(t){
 const dir=mkdtempSync(join(tmpdir(),'snake-owned-spool-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 return dir;
}
const filename='timing-v1.ndjson',topology={rooms:3,seats:12};

test('streams 180,000 synthetic rows through wrap without keeping a duplicate memory trace',async t=>{
 const dir=directory(t),spool=makeTimingSpool(dir,topology),ring=makeOwnedTimingRing(24);
 const collector=makeTimingPageCollector({onRows:spool.append});
 let last;
 const drain=()=>{do{last=ring.take(7);collector.append(last);}while(last.remaining);};
 try{
  for(let n=1;n<=180000;n++){ring.record(ringRow(n));if(n%22===0)drain();}
  drain();
  const witness=collector.finish(last.lastProduced);
  assert.equal(witness.samples,undefined);
  assert.equal(witness.lastProduced,180000);
  assert.ok(!existsSync(join(dir,filename)));
  const evidence=spool.publish(witness);
  assert.equal(evidence.fullTopology,180000);
  assert.equal(statSync(join(dir,filename)).mode&0o777,0o600);
  assert.deepEqual(readdirSync(dir),[filename]);
  const {fullTopology,...expected}=evidence;
  assert.deepEqual(await verifyTimingSpool(dir),expected);
 }finally{spool.abort();}
});

test('missing terminal, gaps, byte changes and pre-existing final cannot publish as success',async t=>{
 const dir=directory(t),spool=makeTimingSpool(dir,topology);
 spool.append([row(1)]);
 assert.throws(()=>spool.publish({dropped:0,pages:1,lastProduced:2}),/incomplete/);
 assert.throws(()=>spool.append([row(3)]),/artifact_row/);
 assert.throws(()=>spool.publish({dropped:0,pages:1,lastProduced:1}),/incomplete/);
 spool.abort();assert.deepEqual(readdirSync(dir),[]);
 const good=makeTimingSpool(dir,topology);
 good.append([row(1),row(2)]);
 good.publish({dropped:0,pages:1,lastProduced:2});
 const path=join(dir,filename),prior=readFileSync(path);
 const collision=makeTimingSpool(dir,topology);
 collision.append([row(1),row(2)]);
 assert.throws(()=>collision.publish({dropped:0,pages:1,lastProduced:2}),{code:'EEXIST'});
 collision.abort();assert.deepEqual(readFileSync(path),prior);
 writeFileSync(path,prior.toString().replace('40000','41000'));
 await assert.rejects(verifyTimingSpool(dir),/artifact_terminal/);
 writeFileSync(path,prior);
 writeFileSync(path,prior.toString().replace('"pages":1','"pages":2'));
 await assert.rejects(verifyTimingSpool(dir),/artifact_terminal/);
 writeFileSync(path,prior);
 appendFileSync(path,'[2]\n');
 await assert.rejects(verifyTimingSpool(dir),/extra_or_oversize/);
 writeFileSync(path,prior.subarray(0,prior.length-1));
 await assert.rejects(verifyTimingSpool(dir),/artifact_incomplete/);
 chmodSync(dir,0o755);
 assert.throws(()=>makeTimingSpool(dir,topology),/private_and_owned/);
});

test('an interrupted actual writer leaves no completed artifact',{timeout:5000},async t=>{
 const dir=directory(t),moduleUrl=new URL('./timing-spool.mjs',import.meta.url).href;
 const setup=`import {makeTimingSpool} from ${JSON.stringify(moduleUrl)};
 const s=makeTimingSpool(${JSON.stringify(dir)},${JSON.stringify(topology)});
 s.append([${JSON.stringify(row(1))}]); console.log('ready'); setInterval(()=>{},1000);`;
 const child=spawn(process.execPath,['--input-type=module','-e',setup],{stdio:['ignore','pipe','inherit']});
 t.after(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');});
 const exited=once(child,'exit');
 const ready=await Promise.race([once(child.stdout,'data').then(([chunk])=>chunk.toString().trim()),
  exited.then(([code,signal])=>`early exit ${code}/${signal}`)]);
 assert.equal(ready,'ready');
 child.kill('SIGKILL');await exited;
 assert.equal(readdirSync(dir).filter(name=>name.endsWith('.partial')).length,1);
 assert.ok(!existsSync(join(dir,filename)));
 await assert.rejects(verifyTimingSpool(dir),{code:'ENOENT'});
});
