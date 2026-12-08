import {DatabaseSync,backup} from 'node:sqlite';
import {chmodSync,closeSync,constants,fstatSync,linkSync,lstatSync,mkdtempSync,openSync,readSync,readdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {createHash,timingSafeEqual} from 'node:crypto';
import {dirname,isAbsolute,join,resolve} from 'node:path';
import {claimMatchAuthority} from '../accounts/match-authority.mjs';
import {ownedLabFile} from './persistent-lab.mjs';
import {canonicalFinal} from '../accounts/match-final.mjs';

const marker='.snake-owned-stage-lab';
const LIMIT=64*1024*1024, WAL_LIMIT=2*LIMIT, ONLINE_BACKUP_BUDGET_MS=5000;
const header=Buffer.from('SQLite format 3\0');
const fail=code=>{throw Error(code);};
const own=i=>!process.getuid||i.uid===process.getuid();
const privateMode=i=>process.platform==='win32'||(i.mode&0o077)===0;
const digest=bytes=>createHash('sha256').update(bytes).digest();
const unchanged=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;

function privateFilePath(path){
 if(typeof path!=='string'||!isAbsolute(path)||resolve(path)!==path)fail('stage_lab_backup_path_invalid');
 const dir=dirname(path),info=lstatSync(dir);
 if(!info.isDirectory()||!own(info)||!privateMode(info)||realpathSync(dir)!==dir)
  fail('stage_lab_backup_private_directory_required');
 return path;
}
function noSidecars(file){
 if(['-wal','-shm','-journal'].some(x=>lstatSync(file+x,{throwIfNoEntry:false})))
  fail('stage_lab_backup_unsealed');
}

// Read the exact supplied bytes without opening them as an SQLite database.
function suppliedBytes(file){
 const before=lstatSync(file,{throwIfNoEntry:false});
 if(!before?.isFile()||before.nlink!==1||!own(before)||!privateMode(before)||before.size<512||before.size>LIMIT)
  fail('stage_lab_backup_file_invalid');
 noSidecars(file);
 const fd=openSync(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
 try{
  const open=fstatSync(fd);
  if(!unchanged(before,open)||!open.isFile()||open.nlink!==1)fail('stage_lab_backup_file_changed');
  const bytes=Buffer.alloc(open.size);
  for(let n=0;n<bytes.length;){
   const got=readSync(fd,bytes,n,bytes.length-n,n);
   if(!got)fail('stage_lab_backup_file_changed');
   n+=got;
  }
  if(!unchanged(open,fstatSync(fd))||!unchanged(open,lstatSync(file)))fail('stage_lab_backup_file_changed');
  noSidecars(file);
  if(!bytes.subarray(0,header.length).equals(header))fail('stage_lab_backup_file_invalid');
  return bytes;
 }finally{closeSync(fd);}
}

// Only mutate the unpublished temporary copy. Password verifiers remain
// portable; login-session digests never remain active in a published backup.
function seal(file,{snapshotActive=false}={}){
 let db,report;
 try{
  db=new DatabaseSync(file);
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON;');
  if(db.prepare('PRAGMA quick_check').get()?.quick_check!=='ok'||db.prepare('PRAGMA foreign_key_check').get())
   fail('stage_lab_backup_integrity');
  const tables=new Map(db.prepare("SELECT name,type,strict FROM pragma_table_list WHERE schema='main'").all().map(row=>[row.name,row]));
  for(const name of ['accounts','sessions','cosmetics','ledger','match_finals','match_outbox','match_lifecycle_v1','match_lifecycle_members_v1']){
   const row=tables.get(name);
   if(row?.type!=='table'||row.strict!==1)fail('stage_lab_backup_integrity');
  }
  if(!snapshotActive&&db.prepare("SELECT 1 FROM match_lifecycle_v1 WHERE state='started' LIMIT 1").get())
   fail('stage_lab_backup_active_matches');
  if(db.prepare(`SELECT 1 FROM accounts a WHERE a.balance IS NOT
      COALESCE((SELECT SUM(delta) FROM ledger l WHERE l.account_id=a.id),0) LIMIT 1`).get())
   fail('stage_lab_backup_integrity');
  if(db.prepare(`WITH receipt_count AS (
    SELECT id, count(*) AS total, min(payload) AS payload FROM (
      SELECT id,payload FROM match_finals UNION ALL SELECT id,payload FROM match_outbox
    ) GROUP BY id
  )
  SELECT 1 FROM match_lifecycle_v1 m LEFT JOIN receipt_count r ON r.id=m.match_id
  WHERE (m.state='final' AND (r.total IS NOT 1 OR r.payload IS NOT m.finish_payload))
      OR (m.state IN ('aborted','started') AND r.total IS NOT NULL)
      OR (m.state='started' AND (m.finish_payload IS NOT NULL OR m.abort_reason IS NOT NULL OR
        EXISTS(SELECT 1 FROM ledger l WHERE l.action_key='match:'||m.match_id))) LIMIT 1`).get())
   fail('stage_lab_backup_integrity');
  let activeMatchesOmitted=0;
  if(snapshotActive){
   if(db.prepare("SELECT 1 FROM main.sqlite_schema WHERE type='trigger' AND lower(tbl_name) IN ('sessions','match_lifecycle_v1') LIMIT 1").get())
    fail('stage_lab_backup_integrity');
   if(db.prepare('SELECT 1 FROM match_finals f JOIN match_outbox q USING(id) LIMIT 1').get())
    fail('stage_lab_backup_integrity');
   for(const {id,payload} of db.prepare('SELECT id,payload FROM match_finals UNION ALL SELECT id,payload FROM match_outbox').iterate()){
    if(canonicalFinal({matchId:id,...JSON.parse(payload)})!==payload)fail('stage_lab_backup_integrity');
   }
  }
  db.exec('BEGIN IMMEDIATE;');
  if(snapshotActive){
   activeMatchesOmitted=db.prepare(`UPDATE match_lifecycle_v1
     SET state='aborted',abort_reason='server_restart' WHERE state='started'`).run().changes;
  }
  db.exec('DELETE FROM sessions; COMMIT; PRAGMA journal_mode=DELETE; VACUUM;');
  if(snapshotActive)report={activeMatchesOmitted,
   pending:db.prepare('SELECT count(*) AS n FROM match_outbox').get().n,
   finished:db.prepare('SELECT count(*) AS n FROM match_finals').get().n};
 }catch(error){
  if(error?.message==='stage_lab_backup_active_matches')throw error;
  fail('stage_lab_backup_integrity');
 }finally{db?.close();}
 noSidecars(file);
 chmodSync(file,0o600);
 return report;
}
function publication(file,path){
 try{linkSync(file,path);}
 catch(error){if(error.code==='EEXIST')fail('stage_lab_backup_destination_exists');throw error;}
}

// Offline local lab only. Uses native SQLite backup under the same ownership
// fence as the game, including data committed to its database's WAL.
export async function backupPersistentStageLab({directory,outputFile}={}){
 const source=ownedLabFile(directory),path=privateFilePath(outputFile);
 if(dirname(path)===dirname(source)||lstatSync(path,{throwIfNoEntry:false}))
  fail('stage_lab_backup_destination_exists');
 const info=lstatSync(source,{throwIfNoEntry:false});
 if(!info?.isFile()||info.size<512||info.size>LIMIT)fail('stage_lab_backup_file_invalid');
 let lock,folder,db;
 try{
  lock=claimMatchAuthority(source);
  folder=mkdtempSync(join(dirname(path),'.snake-stage-backup-'));
  const temp=join(folder,'checkpoint.sqlite');
  db=new DatabaseSync(lock.path,{readOnly:true});
  await backup(db,temp);
  db.close();db=undefined;
  seal(temp);
  const bytes=suppliedBytes(temp);
  publication(temp,path);
  return {sha256:digest(bytes).toString('hex'),bytes:bytes.length};
 }finally{
  try{db?.close();}finally{try{if(folder)rmSync(folder,{recursive:true,force:true});}finally{lock?.close();}}
 }
}

// Owned online lab only. Opens a read-only WAL transaction and never claims
// the game writer lease. WAL-index reader coordination is SQLite's normal
// shared-memory protocol, not an update to source game or account records.
export async function backupOnlinePersistentStageLab({directory,outputFile}={}){
 const source=ownedLabFile(directory),path=privateFilePath(outputFile);
 if(dirname(path)===dirname(source)||lstatSync(path,{throwIfNoEntry:false}))
  fail('stage_lab_backup_destination_exists');
 const info=lstatSync(source,{throwIfNoEntry:false});
 if(!info?.isFile()||info.size<512||info.size>LIMIT)fail('stage_lab_backup_file_invalid');
 const wal=lstatSync(source+'-wal',{throwIfNoEntry:false}),shm=lstatSync(source+'-shm',{throwIfNoEntry:false});
 if(!wal?.isFile()||!shm?.isFile()||wal.size>WAL_LIMIT)
  fail('stage_lab_backup_online_wal_required');
 const sameSource=()=>{
  const current=lstatSync(source,{throwIfNoEntry:false});
  return ownedLabFile(directory)===source&&current?.isFile()&&current.nlink===1&&
   current.dev===info.dev&&current.ino===info.ino;
 };
 let folder,db;
 const started=performance.now();
 const budget=(pages,pageSize)=>{
  if(performance.now()-started>ONLINE_BACKUP_BUDGET_MS)fail('stage_lab_backup_online_deadline');
  if(!Number.isSafeInteger(pages)||pages<1||pages*pageSize>LIMIT)fail('stage_lab_backup_file_invalid');
 };
 try{
  folder=mkdtempSync(join(dirname(path),'.snake-stage-online-backup-'));
  const temp=join(folder,'checkpoint.sqlite');
  if(!sameSource())fail('stage_lab_backup_file_changed');
  db=new DatabaseSync(source,{readOnly:true});
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA busy_timeout=750; BEGIN;');
  const pages=db.prepare('PRAGMA page_count').get().page_count; // establish the WAL read snapshot
  const pageSize=db.prepare('PRAGMA page_size').get().page_size;
  budget(pages,pageSize);
  if(db.prepare('PRAGMA journal_mode').get().journal_mode!=='wal')fail('stage_lab_backup_online_wal_required');
  await backup(db,temp,{rate:256,progress:({totalPages})=>budget(totalPages,pageSize)});
  db.exec('ROLLBACK;');
  db.close();db=undefined;
  budget(pages,pageSize);
  if(!sameSource())fail('stage_lab_backup_file_changed');
  const facts=seal(temp,{snapshotActive:true});
  const bytes=suppliedBytes(temp);
  const sha256=digest(bytes).toString('hex');
  budget(pages,pageSize);
  publication(temp,path);
  return {sha256,bytes:bytes.length,...facts,elapsedMs:Math.round(performance.now()-started)};
 }finally{
  try{db?.close();}finally{if(folder)rmSync(folder,{recursive:true,force:true});}
 }
}

// Verify and re-normalize the isolated copy before acquiring target ownership.
// A held sidecar fence then prevents a simultaneous launcher from racing init.
export async function restorePersistentStageLab({backupFile,expectedSha256,directory}={}){
 const target=ownedLabFile(directory),from=privateFilePath(backupFile);
 if(typeof expectedSha256!=='string'||expectedSha256.length!==64||!/^[a-f0-9]{64}$/.test(expectedSha256))fail('stage_lab_backup_checksum_required');
 const empty=()=>readdirSync(dirname(target)).every(name=>name===marker);
 if(!empty())fail('stage_lab_backup_target_not_empty');
 const bytes=suppliedBytes(from);
 if(!timingSafeEqual(digest(bytes),Buffer.from(expectedSha256,'hex')))fail('stage_lab_backup_checksum_mismatch');
 let folder,lock;
 try{
  // Atomic publication requires a temporary path on the same filesystem.
  folder=mkdtempSync(join(dirname(dirname(target)),'.snake-stage-restore-'));
  const temp=join(folder,'checkpoint.sqlite');
  writeFileSync(temp,bytes,{flag:'wx',mode:0o600});
  seal(temp);
  if(!empty()||ownedLabFile(directory)!==target)fail('stage_lab_backup_target_not_empty');
  lock=claimMatchAuthority(target);
  const rows=readdirSync(dirname(target));
  const sidecar='snake-stage-lab.sqlite.match-authority.sqlite';
  if(rows.some(name=>![marker,sidecar,sidecar+'-journal',sidecar+'-shm',sidecar+'-wal'].includes(name)))
   fail('stage_lab_backup_target_not_empty');
  publication(temp,target);
  return {restored:true,sessionsRevoked:true};
 }finally{
  try{if(folder)rmSync(folder,{recursive:true,force:true});}finally{lock?.close();}
 }
}
