import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {chmod,mkdir,mkdtemp,readdir,readFile,rm,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {makePersistentStagingLab} from './persistent-lab.mjs';
import {backupPersistentStageLab,restorePersistentStageLab} from './persistent-lab-backup.mjs';
import {digest} from './gate.mjs';
import {createAccounts} from '../accounts/accounts.mjs';

const marker='.snake-owned-stage-lab',storage='snake-stage-lab.sqlite';
const pass='synthetic-stage-lab-backup-pass',origin='https://127.0.0.1:39155';
const auth={username:'Gated_Restore_QA',password:'only-a-test-backup-login-821'};
async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'snake-stage-lab-cold-test-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const dirs={};
 for(const n of ['source','target','backup']){
  const dir=dirs[n]=join(root,n);await mkdir(dir,{mode:0o700});
  if(n!=='backup')await writeFile(join(dir,marker),'snake-owned-stage-lab-v1\n',{mode:0o600});
 }
 return {...dirs,outputFile:join(dirs.backup,'approved.sqlite')};
}
const cook=r=>r.headers.get('set-cookie').split(';',1)[0];
async function boot(directory){
 const server=makePersistentStagingLab({directory,codeHash:digest(pass),publicOrigin:origin});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port;
 const call=(path,{cookie,data,form}={})=>fetch(base+path,{
  method:data||form?'POST':'GET',redirect:'manual',signal:AbortSignal.timeout(6000),
  headers:{...(cookie?{cookie}:{}),...(data?{'content-type':'application/json',origin}:{})},
  body:data?JSON.stringify(data):form?new URLSearchParams(form):undefined});
 return {call,stop:()=>server.stop()};
}
const gate=async call=>cook(await call('/access',{form:{code:pass}}));

test('cold backup is fenced; snapshot verification is no-clobber; fresh browser auth restores account and cosmetic',async t=>{
 const f=await fixture(t),first=await boot(f.source);
 t.after(()=>first.stop());
 const entry=await gate(first.call);
 const registration=await first.call('/api/account/register',{cookie:entry,data:auth});
 assert.equal(registration.status,201);
 const sourceCookie=cook(registration),cookie=entry+'; '+sourceCookie;
 assert.equal((await first.call('/api/account/buy',{cookie,data:{itemId:'mint',requestId:'synthetic-backup-buymint-103'}})).status,200);
 assert.equal((await first.call('/api/account/equip',{cookie,data:{itemId:'mint'}})).status,200);
 await assert.rejects(backupPersistentStageLab({directory:f.source,outputFile:f.outputFile}),{message:'match_authority_in_use'});
 assert.deepEqual(await readdir(f.backup),[]);
 await first.stop();

 const snapshot=await backupPersistentStageLab({directory:f.source,outputFile:f.outputFile});
 const original=await readFile(f.outputFile);
 assert.equal(snapshot.bytes,original.length);
 assert.equal(snapshot.sha256,createHash('sha256').update(original).digest('hex'));
 assert.deepEqual(await readdir(f.backup),['approved.sqlite']);
 await assert.rejects(backupPersistentStageLab({directory:f.source,outputFile:f.outputFile}),{message:'stage_lab_backup_destination_exists'});
 assert.deepEqual(await readFile(f.outputFile),original);

 await assert.rejects(restorePersistentStageLab({backupFile:f.outputFile,expectedSha256:'0'.repeat(64),directory:f.target}),
  {message:'stage_lab_backup_checksum_mismatch'});
 assert.deepEqual(await readdir(f.target),[marker]);
 const occupied=join(f.target,storage);
 await writeFile(occupied,'only synthetic unrelated target bytes');
 await assert.rejects(restorePersistentStageLab({backupFile:f.outputFile,expectedSha256:snapshot.sha256,directory:f.target}),
  {message:'stage_lab_backup_target_not_empty'});
 assert.equal(await readFile(occupied,'utf8'),'only synthetic unrelated target bytes');
 await rm(occupied);
 assert.deepEqual(await restorePersistentStageLab({backupFile:f.outputFile,expectedSha256:snapshot.sha256,directory:f.target}),
  {restored:true,sessionsRevoked:true});
 assert.deepEqual(await readFile(f.outputFile),original);

 const restored=await boot(f.target);
 t.after(()=>restored.stop());
 const nextGate=await gate(restored.call);
 assert.equal((await restored.call('/api/account/me',{cookie:nextGate+'; '+sourceCookie})).status,401);
 const login=await restored.call('/api/account/login',{cookie:nextGate,data:auth});
 assert.equal(login.status,200);
 const profile=await (await restored.call('/api/account/me',{cookie:nextGate+'; '+cook(login)})).json();
 assert.equal(profile.balance,40);
 assert.equal(profile.equipped,'mint');
 assert.deepEqual(profile.inventory,['mint']);
 await restored.stop();

 const reopened=await boot(f.source);
 t.after(()=>reopened.stop());
 const reopenedGate=await gate(reopened.call);
 assert.equal((await reopened.call('/api/account/me',{cookie:reopenedGate+'; '+sourceCookie})).status,200);
 await reopened.stop();
});

test('backup preserves committed WAL under the cold fence and omits the original lock, without modifying original sessions',async t=>{
 const f=await fixture(t);
 const app=await boot(f.source);
 t.after(()=>app.stop());
 const access=await gate(app.call);
 const created=await app.call('/api/account/register',{cookie:access,data:auth});
 assert.equal(created.status,201);
 await app.stop();
 const writer=new DatabaseSync(join(f.source,storage));
 t.after(()=>writer.close());
 writer.exec(`PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; BEGIN IMMEDIATE;
  UPDATE accounts SET balance=balance+3;
  INSERT INTO ledger(account_id,action_key,delta,time) SELECT id,'synthetic-wal-event',3,1 FROM accounts;
  COMMIT;`);
 assert.ok((await readdir(f.source)).includes(storage+'-wal'));
 const snapshot=await backupPersistentStageLab({directory:f.source,outputFile:f.outputFile});
 assert.equal(writer.prepare('SELECT count(*) AS n FROM sessions').get().n,1);
 assert.deepEqual(await readdir(f.backup),['approved.sqlite']);
 await restorePersistentStageLab({backupFile:f.outputFile,expectedSha256:snapshot.sha256,directory:f.target});
 const restored=new DatabaseSync(join(f.target,storage),{readOnly:true});
 try {
  assert.equal(restored.prepare('SELECT balance FROM accounts').get().balance,103);
  assert.equal(restored.prepare('SELECT count(*) AS n FROM sessions').get().n,0);
 }finally{restored.close();}
});

test('an insecure backup directory or an active lifecycle row is not silently snapshotted',async t=>{
 const f=await fixture(t);
 const app=await boot(f.source);t.after(()=>app.stop());
 await app.stop();
 if(process.platform!=='win32'){
  await chmod(f.backup,0o755);
  await assert.rejects(backupPersistentStageLab({directory:f.source,outputFile:f.outputFile}),{message:'stage_lab_backup_private_directory_required'});
  await chmod(f.backup,0o700);
 }
 const db=new DatabaseSync(join(f.source,storage));
 try{
  db.exec(`INSERT INTO match_lifecycle_v1(match_id,owner,start_payload,state,started_at)
   VALUES('synthetic-inflight-34','synthetic-cold-owner','{}','started',0)`);
 }finally{db.close();}
 await assert.rejects(backupPersistentStageLab({directory:f.source,outputFile:f.outputFile}),{message:'stage_lab_backup_active_matches'});
 assert.deepEqual(await readdir(f.backup),[]);
});

test('one committed pending receipt can settle once on restored database; conflicting overlap refuses snapshot',async t=>{
 const f=await fixture(t),first=await boot(f.source);
 t.after(()=>first.stop());
 const entry=await gate(first.call);
 const registration=await first.call('/api/account/register',{cookie:entry,data:auth});
 assert.equal(registration.status,201);
 const {id}=await registration.json();
 await first.stop();

 const file=join(f.source,storage);
 const accounts=createAccounts({dbPath:file,durableSimulation:true});
 const matchId='fixture-backup-one-pending',seat='fixture-seat-one';
 try{
  accounts.beginTimedMatch({matchId,room:'REST27',round:1,arena:'ice',seed:19,rulesVersion:'fixture-v1',
   roster:[{seat,account:id}]});
  accounts.commitTimedFinal({matchId,arena:'ice',cause:'time',ranking:[{id:seat,nick:'Fixture',score:4,rank:1}],
   awards:[{userId:id,coins:10,seat}]});
 }finally{accounts.close();}
 const approved=await backupPersistentStageLab({directory:f.source,outputFile:f.outputFile});

 // Test only: one exact pending receipt plus a different already-final row
 // for the same lifecycle ID must be an integrity error, not counted as one.
 const inconsistent=new DatabaseSync(file);
 try{inconsistent.prepare('INSERT INTO match_finals(id,payload,time) VALUES(?,?,?)').run(matchId,'{}',1);}
 finally{inconsistent.close();}
 const sourceBefore=await readFile(file);
 await assert.rejects(backupPersistentStageLab({directory:f.source,outputFile:join(f.backup,'conflict.sqlite')}),
  {message:'stage_lab_backup_integrity'});
 assert.deepEqual(await readFile(file),sourceBefore);
 assert.deepEqual(await readdir(f.backup),['approved.sqlite']);

 await restorePersistentStageLab({backupFile:f.outputFile,expectedSha256:approved.sha256,directory:f.target});
 for(let attempt=0;attempt<2;attempt++){
  const restored=await boot(f.target);
  try{
   const restoredGate=await gate(restored.call);
   const login=await restored.call('/api/account/login',{cookie:restoredGate,data:auth});
   assert.equal(login.status,200);
   const profile=await (await restored.call('/api/account/me',{cookie:restoredGate+'; '+cook(login)})).json();
   assert.equal(profile.balance,110);
   assert.equal(profile.recentMatches.length,1);
   assert.equal(profile.recentMatches[0].coins,10);
   assert.equal(profile.pendingMatches,undefined);
  }finally{await restored.stop();}
  const inspect=new DatabaseSync(join(f.target,storage),{readOnly:true});
  try{
   assert.equal(inspect.prepare('SELECT count(*) AS n FROM match_outbox').get().n,0);
   assert.equal(inspect.prepare("SELECT count(*) AS n FROM ledger WHERE action_key=?").get('match:'+matchId).n,1);
  }finally{inspect.close();}
 }
});
