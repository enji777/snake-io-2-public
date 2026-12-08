import {closeSync,constants,fstatSync,lstatSync,mkdtempSync,openSync,readSync,rmSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {inspectSQLiteSnapshot} from './migrate-local.mjs';

const LIMIT=64*1024*1024;
const header=Buffer.from('SQLite format 3\0');
const publicCodes=new Set(['source_integrity','source_lifecycle_schema_invalid','source_matches_in_progress',
 'source_lifecycle_receipt_conflict','local_snapshot_limit','source_payload_conflict','source_final_already_pending',
 'source_account_missing','source_ledger_invalid','source_balance_mismatch','source_id_limit','source_reward_mismatch',
 'source_reward_missing','backup_not_regular','backup_not_sqlite','backup_has_sidecar','backup_changed','backup_digest_mismatch',
 'backup_digest_required']);
const reject=code=>{throw new Error(code);};
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;

function forbidSidecars(path){
 if(['-wal','-shm','-journal'].some(suffix=>lstatSync(path+suffix,{throwIfNoEntry:false})))
  reject('backup_has_sidecar');
}

export function previewOwnedSQLiteCopy(path,expected){
 if(typeof expected!=='string'||expected.length!==64||/[^a-f0-9]/.test(expected))reject('backup_digest_required');
 const before=lstatSync(path,{throwIfNoEntry:false});
 if(!before?.isFile()||before.size<512||before.size>LIMIT||before.nlink!==1)reject('backup_not_regular');
 forbidSidecars(path);
 let fd,dir;
 try{
  fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
  const source=fstatSync(fd);
  if(!source.isFile()||!same(source,before))reject('backup_changed');
  const bytes=Buffer.alloc(source.size);
  for(let offset=0;offset<bytes.length;){
   const count=readSync(fd,bytes,offset,bytes.length-offset,offset);
   if(!count)reject('backup_changed');
   offset+=count;
  }
  if(!same(fstatSync(fd),source)||!same(lstatSync(path),before))reject('backup_changed');
  forbidSidecars(path);
  if(!bytes.subarray(0,header.length).equals(header))reject('backup_not_sqlite');
  const actual=createHash('sha256').update(bytes).digest('hex');
  if(actual!==expected)reject('backup_digest_mismatch');
  dir=mkdtempSync(join(tmpdir(),'snake-sqlite-preflight-'));
  const clone=join(dir,'copy.sqlite');
  writeFileSync(clone,bytes,{flag:'wx',mode:0o600});
  return inspectSQLiteSnapshot(clone);
 }finally{
  if(fd!==undefined)closeSync(fd);
  if(dir)rmSync(dir,{recursive:true,force:true});
 }
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [flag,path,expected,...extra]=process.argv.slice(2);
 if(flag!=='--owned-sqlite-copy'||!path||!expected||extra.length){
  console.error('Usage: node check-sqlite-copy.mjs --owned-sqlite-copy <snapshot.sqlite> <sha256>');
  process.exitCode=2;
 }else try{
  console.log(JSON.stringify({ok:true,...previewOwnedSQLiteCopy(path,expected)}));
 }catch(e){
  console.error(JSON.stringify({ok:false,reason:publicCodes.has(e?.message)?e.message:'backup_unreadable_or_invalid'}));
  process.exitCode=1;
 }
}
