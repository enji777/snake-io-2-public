import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {makeMatchLifecycle} from './match-lifecycle.mjs';
const seed={matchId:'durable-match-1',owner:'authority-first',room:'ABCDEF',round:1,arena:'night',seed:123,
 rulesVersion:'online-rules-v1',policy:'sqlite-compat-v1',
 roster:[{seat:'player-seat-1',account:4},{seat:'player-seat-2',account:null}]};

test('fixed start and atomic receipt reject retries that try different decisions',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec('CREATE TABLE receipts(id TEXT PRIMARY KEY)');
  const stage=makeMatchLifecycle(db);
  assert.throws(()=>stage.start({...seed,owner:undefined}),/invalid_start/);
  assert.throws(()=>stage.start({...seed,roster:[{seat:'player-seat-1',account:null}]}),/not_economic/);
  assert.deepEqual(stage.start(seed),{inserted:true,state:'started'});
  assert.deepEqual(stage.start(seed),{inserted:false,state:'started'});
  assert.throws(()=>stage.start({...seed,seed:124}),/start_conflict/);
  const end={id:seed.matchId,owner:seed.owner,canonical:'{"scores":[1,2]}'};
  const add=()=>db.prepare('INSERT INTO receipts VALUES(?)').run(end.id);
  assert.throws(()=>stage.final(end,()=>{add();throw Error('interrupted');}),/interrupted/);
  assert.equal(stage.read(end.id).state,'started');
  assert.equal(db.prepare('SELECT count(*) n FROM receipts').get().n,0);
  assert.deepEqual(stage.final(end,add),{replayed:false});
  assert.deepEqual(stage.final(end,add),{replayed:true});
  assert.throws(()=>stage.final({...end,canonical:'different'},add),/final_conflict/);
  assert.equal(db.prepare('SELECT count(*) n FROM receipts').get().n,1);
  assert.equal(stage.markAbandoned('replacement-owner'),0);
 }finally{db.close();}
});

test('SIGKILL after the durable start is recovered as a technical abort with no payout',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'snake-native-lifecycle-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const file=join(dir,'lifecycle.sqlite');
 const mod=new URL('./match-lifecycle.mjs',import.meta.url).href;
 const processCode=`import {DatabaseSync} from 'node:sqlite';import {makeMatchLifecycle} from ${JSON.stringify(mod)};
 const db=new DatabaseSync(process.argv[1]);const lifecycle=makeMatchLifecycle(db);
 lifecycle.start(JSON.parse(process.argv[2]));console.log('READY');setInterval(()=>{},1000);`;
 const child=spawn(process.execPath,['--input-type=module','-e',processCode,file,JSON.stringify(seed)]);
 t.after(()=>{if(child.exitCode===null&&!child.killed)child.kill('SIGKILL');});
 const [buf]=await once(child.stdout,'data');assert.match(String(buf),/READY/);
 const exit=once(child,'exit');child.kill('SIGKILL');const [,signal]=await exit;assert.equal(signal,'SIGKILL');
 const db=new DatabaseSync(file);
 try{
  const fresh=makeMatchLifecycle(db);
  assert.equal(fresh.read(seed.matchId).state,'started');
  assert.equal(fresh.markAbandoned('restarted-owner'),1);
  assert.equal(fresh.markAbandoned('restarted-owner'),0);
  assert.equal(fresh.read(seed.matchId).state,'aborted');
  assert.equal(fresh.read(seed.matchId).abort_reason,'server_restart');
  assert.throws(()=>fresh.final({id:seed.matchId,owner:seed.owner,canonical:'do not create a result'},()=>assert.fail('never pay abort')),/authority_lost/);
 }finally{db.close();}
});
