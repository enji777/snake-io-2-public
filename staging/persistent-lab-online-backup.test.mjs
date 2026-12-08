import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdir,mkdtemp,readdir,readFile,rm,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {Readable} from 'node:stream';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createAccounts} from '../accounts/accounts.mjs';
import {backupOnlinePersistentStageLab,backupPersistentStageLab,restorePersistentStageLab} from './persistent-lab-backup.mjs';

const marker='.snake-owned-stage-lab',storage='snake-stage-lab.sqlite';
const auth={username:'Gated_Online_Snapshot_QA',password:'only-a-test-snapshot-login-874'};
const matches={final:'snapshot-already-paid-01',pending:'snapshot-queued-payment-02',active:'snapshot-current-match-03'};
const seat='snapshot-roster-seat';
async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'snake-stage-lab-online-test-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const dirs={};
 for(const n of ['source','target','backup']){
  const dir=dirs[n]=join(root,n);await mkdir(dir,{mode:0o700});
  if(n!=='backup')await writeFile(join(dir,marker),'snake-owned-stage-lab-v1\n',{mode:0o600});
 }
 return {...dirs,outputFile:join(dirs.backup,'approved.sqlite')};
}
function activate(directory){
 const dbPath=join(directory,storage);
 const accounts=createAccounts({dbPath,durableSimulation:true});
 const call=async (path,body,cookie)=>{
  const req=Readable.from(body?[Buffer.from(JSON.stringify(body))]:[]);
  Object.assign(req,{method:body?'POST':'GET',url:'/api/account/'+path,
   headers:{...(body?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},socket:{remoteAddress:'127.0.0.1'}});
  let response;
  const res={writeHead(status,headers){response={status,headers};},
   end(data){response.body=JSON.parse(data);}};
  assert.equal(await accounts.handle(req,res),true);
  return response;
 };
 return {dbPath,accounts,call};
}
const cookie=r=>r.headers['Set-Cookie'].split(';')[0];
function start(accounts,account,matchId){
 accounts.beginTimedMatch({matchId,room:'REST27',round:1,arena:'ice',seed:19,rulesVersion:'fixture-v1',
  roster:[{seat,account}]});
}
function finish(accounts,userId,matchId){
 accounts.commitTimedFinal({matchId,arena:'ice',cause:'time',ranking:[{id:seat,nick:'Fixture',score:4,rank:1}],
  awards:[{userId,coins:10,seat}]});
}
function view(path,id){
 const db=new DatabaseSync(path,{readOnly:true});
 try {
  const match=db.prepare('SELECT state,finish_payload,abort_reason FROM match_lifecycle_v1 WHERE match_id=?').get(id);
  const receipts=db.prepare(`SELECT count(*) AS n FROM (
    SELECT id FROM match_finals WHERE id=? UNION ALL SELECT id FROM match_outbox WHERE id=?
   )`).get(id,id).n;
  const ledger=db.prepare('SELECT count(*) AS n FROM ledger WHERE action_key=?').get('match:'+id).n;
  return {state:match.state,final:match.finish_payload!==null,reason:match.abort_reason??null,receipts,ledger};
 }finally{db.close();}
}

test('online snapshot does not take caller authority; copy omits active round while source finishes it naturally',async t=>{
 const f=await fixture(t),first=activate(f.source),{accounts,dbPath}=first;
 t.after(()=>accounts.close());
 const created=await first.call('register',auth);
 assert.equal(created.status,201);
 const {id}=created.body,sourceCookie=cookie(created);
 start(accounts,id,matches.final);finish(accounts,id,matches.final);
 assert.equal(accounts.drainMatchOutbox(),1);
 start(accounts,id,matches.pending);finish(accounts,id,matches.pending);
 start(accounts,id,matches.active);
 await assert.rejects(backupPersistentStageLab({directory:f.source,outputFile:f.outputFile}),{message:'match_authority_in_use'});
 assert.deepEqual(view(dbPath,matches.active),{state:'started',final:false,reason:null,receipts:0,ledger:0});

 const copying=backupOnlinePersistentStageLab({directory:f.source,outputFile:f.outputFile});
 // The reader has pinned its SQLite transaction at the point its async native
 // backup yielded; this independent writer continues with a genuine final.
 finish(accounts,id,matches.active);
 const archive=await copying;
 assert.deepEqual({active:archive.activeMatchesOmitted,pending:archive.pending,finished:archive.finished},
  {active:1,pending:1,finished:1});
 assert.ok(Number.isInteger(archive.elapsedMs)&&archive.elapsedMs>=0);
 const bytes=await readFile(f.outputFile);
 assert.equal(bytes.length,archive.bytes);
 assert.equal(createHash('sha256').update(bytes).digest('hex'),archive.sha256);
 assert.deepEqual(view(dbPath,matches.active),{state:'final',final:true,reason:null,receipts:1,ledger:0});
 assert.equal(accounts.drainMatchOutbox(),2,'running source retained both real committed payments');
 assert.equal((await first.call('me',undefined,sourceCookie)).body.balance,130);
 assert.deepEqual(view(dbPath,matches.active),{state:'final',final:true,reason:null,receipts:1,ledger:1});
 await assert.rejects(backupOnlinePersistentStageLab({directory:f.source,outputFile:f.outputFile}),
  {message:'stage_lab_backup_destination_exists'});
 assert.deepEqual(await readFile(f.outputFile),bytes);
 assert.deepEqual(await readdir(f.backup),['approved.sqlite']);

 await restorePersistentStageLab({backupFile:f.outputFile,expectedSha256:archive.sha256,directory:f.target});
 const restored=activate(f.target);
 t.after(()=>restored.accounts.close());
 assert.equal((await restored.call('me',undefined,sourceCookie)).status,401);
 const login=await restored.call('login',auth);
 assert.equal(login.status,200);
 const newCookie=cookie(login);
 const before=(await restored.call('me',undefined,newCookie)).body;
 assert.equal(before.balance,110);assert.equal(before.recentMatches.length,1);
 assert.ok(before.pendingMatches.some(m=>m.state==='aborted'&&m.reason==='server_restart'));
 assert.equal(restored.accounts.drainMatchOutbox(),1);
 assert.equal(restored.accounts.drainMatchOutbox(),0);
 const after=(await restored.call('me',undefined,newCookie)).body;
 assert.equal(after.balance,120);
 assert.equal(after.recentMatches.length,2);
 assert.deepEqual(view(restored.dbPath,matches.active),{state:'aborted',final:false,reason:'server_restart',receipts:0,ledger:0});
 assert.deepEqual(view(restored.dbPath,matches.pending),{state:'final',final:true,reason:null,receipts:1,ledger:1});
});

test('rejects stray receipts, prior ledger awards and dishonest active lifecycle data; never publishes a corrupt copy',async t=>{
 const f=await fixture(t),first=activate(f.source),{accounts,dbPath}=first;
 t.after(()=>accounts.close());
 const created=await first.call('register',auth);
 assert.equal(created.status,201);
 const {id}=created.body;
 start(accounts,id,matches.active);
 const writer=new DatabaseSync(dbPath);
 t.after(()=>writer.close());
 const cases=[
  ["INSERT INTO match_outbox(id,payload,recorded_at,retry_at) VALUES(?, '{}',0,0)",
   'DELETE FROM match_outbox WHERE id=?'],
  ["INSERT INTO match_finals(id,payload,time) VALUES(?, '{}',0)",
   'DELETE FROM match_finals WHERE id=?'],
  ["UPDATE match_lifecycle_v1 SET finish_payload='{}' WHERE match_id=?",
   'UPDATE match_lifecycle_v1 SET finish_payload=NULL WHERE match_id=?'],
  ["UPDATE match_lifecycle_v1 SET abort_reason='server_restart' WHERE match_id=?",
   'UPDATE match_lifecycle_v1 SET abort_reason=NULL WHERE match_id=?'],
 ];
 for(const [inject,clean] of cases){
  writer.prepare(inject).run(matches.active);
  await assert.rejects(backupOnlinePersistentStageLab({directory:f.source,outputFile:f.outputFile}),
   {message:'stage_lab_backup_integrity'});
  assert.deepEqual(await readdir(f.backup),[]);
  assert.equal(view(dbPath,matches.active).state,'started');
  writer.prepare(clean).run(matches.active);
 }
 writer.exec('BEGIN IMMEDIATE');
 writer.prepare('UPDATE accounts SET balance=balance+10 WHERE id=?').run(id);
 writer.prepare('INSERT INTO ledger(account_id,action_key,delta,time) VALUES(?,?,10,0)').run(id,'match:'+matches.active);
 writer.exec('COMMIT');
 await assert.rejects(backupOnlinePersistentStageLab({directory:f.source,outputFile:f.outputFile}),
  {message:'stage_lab_backup_integrity'});
 assert.deepEqual(await readdir(f.backup),[]);
 assert.deepEqual(view(dbPath,matches.active),{state:'started',final:false,reason:null,receipts:0,ledger:1});
});
