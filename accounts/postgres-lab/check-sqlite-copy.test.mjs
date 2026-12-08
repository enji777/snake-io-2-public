import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync,backup} from 'node:sqlite';
import {cp,mkdtemp,readFile,readdir,rm,symlink,writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {Readable} from 'node:stream';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createAccounts} from '../accounts.mjs';
import {inspectSQLiteSnapshot} from './migrate-local.mjs';
import {previewOwnedSQLiteCopy} from './check-sqlite-copy.mjs';

const user='Dry_Archive_QA', pass='synthetic-internal-archive-check-721';
const digest=async file=>createHash('sha256').update(await readFile(file)).digest('hex');
const cliPath=fileURLToPath(new URL('./check-sqlite-copy.mjs',import.meta.url));
function cli(...args){
 const run=spawnSync(process.execPath,['--disable-warning=ExperimentalWarning',cliPath,...args],{encoding:'utf8',timeout:8000});
 assert.ifError(run.error);assert.equal(run.signal,null);
 return run;
}
async function archive(t,{open=false}={}){
 const folder=await mkdtemp(join(tmpdir(),'snake-owned-source-check-'));
 t.after(()=>rm(folder,{recursive:true,force:true}));
 const file=join(folder,'original.sqlite'),snapshot=join(folder,'backup.sqlite');
 const now=()=>Date.UTC(2031,0,1,23,59,45);
 const accounts=createAccounts({dbPath:file,durableSimulation:true,now});
 try{
  const req=Readable.from([Buffer.from(JSON.stringify({username:user,password:pass}))]);
  Object.assign(req,{method:'POST',url:'/api/account/register',headers:{'content-type':'application/json'},socket:{remoteAddress:'127.0.0.1'}});
  let response,cookie;
  const res={writeHead(status,headers){assert.equal(status,201);cookie=headers['Set-Cookie'];},
   end(body){response=JSON.parse(body);}};
  assert.equal(await accounts.handle(req,res),true);
  assert.ok(cookie&&response.id);
  const seat='preflight-seat-demo',matchId='snapshot-final-demo';
  const start=(id,round)=>accounts.beginTimedMatch({matchId:id,room:'ABCDEF',round,arena:'night',seed:123,
   rulesVersion:'online-rules-v1',roster:[{seat,account:response.id}]});
  start(matchId,1);
  accounts.commitTimedFinal({matchId,arena:'night',cause:'time',
   ranking:[{id:seat,nick:user,score:1,rank:1}],awards:[{userId:response.id,seat,coins:10}]});
  assert.equal(accounts.drainMatchOutbox(),1);
  if(open)start('snapshot-open-demo',2);
  const src=new DatabaseSync(file,{readOnly:true});
  try{await backup(src,snapshot);}finally{src.close();}
 }finally{accounts.close();}
 return {folder,snapshot,stamp:await digest(snapshot)};
}

test('standalone checker agrees with importer source validation and only emits counts without modifying the snapshot',async t=>{
 const {folder,snapshot,stamp}=await archive(t);
 const copyForUnwrappedInspector=join(folder,'independent-inspector.sqlite');
 await cp(snapshot,copyForUnwrappedInspector);
 const filenames=await readdir(folder);
 const expected={accounts:1,cosmetics:0,ledger:2,finals:1,pending:0,sessionsImported:0};
 assert.deepEqual(previewOwnedSQLiteCopy(snapshot,stamp),expected);
 const run=cli('--owned-sqlite-copy',snapshot,stamp);
 assert.equal(run.status,0,run.stderr);
 assert.deepEqual(JSON.parse(run.stdout),{ok:true,...expected});
 assert.doesNotMatch(run.stdout,new RegExp(user+'|'+pass+'|snapshot-final-demo|preflight-seat-demo'));
 assert.equal(await digest(snapshot),stamp);
 assert.deepEqual(await readdir(folder),filenames);
 assert.deepEqual(inspectSQLiteSnapshot(copyForUnwrappedInspector),expected);
});

test('preview rejects in-progress matches and internally inconsistent wallets without a destination connection',async t=>{
 const early=await archive(t,{open:true});
 const stopped=await archive(t);
 assert.throws(()=>previewOwnedSQLiteCopy(early.snapshot,early.stamp),{message:'source_matches_in_progress'});
 const bad=join(stopped.folder,'balance.sqlite');await cp(stopped.snapshot,bad);
 const db=new DatabaseSync(bad);
 try{db.exec('UPDATE accounts SET balance=balance+1');}finally{db.close();}
 const badHash=await digest(bad);
 assert.throws(()=>previewOwnedSQLiteCopy(bad,badHash),{message:'source_balance_mismatch'});
 const run=cli('--owned-sqlite-copy',bad,badHash);
 assert.equal(run.status,1);
 assert.equal(run.stdout,'');
 assert.deepEqual(JSON.parse(run.stderr),{ok:false,reason:'source_balance_mismatch'});
 assert.equal(await digest(bad),badHash);
});

test('preview refuses wrong checksum, journal-dependent input and symlinks before activating any migration',async t=>{
 const {folder,snapshot,stamp}=await archive(t);
 for(const wrong of ['not-a-hash','0'.repeat(64)]){
  assert.throws(()=>previewOwnedSQLiteCopy(snapshot,wrong),
   {message:wrong.length===64?'backup_digest_mismatch':'backup_digest_required'});
 }
 await writeFile(snapshot+'-wal','synthetic sidecar');
 assert.throws(()=>previewOwnedSQLiteCopy(snapshot,stamp),{message:'backup_has_sidecar'});
 await rm(snapshot+'-wal');
 if(process.platform!=='win32'){
  const link=join(folder,'linked.sqlite');await symlink(snapshot,link);
  assert.throws(()=>previewOwnedSQLiteCopy(link,stamp),{message:'backup_not_regular'});
 }
 assert.equal(await digest(snapshot),stamp);
});
