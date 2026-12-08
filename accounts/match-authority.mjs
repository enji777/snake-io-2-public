import {DatabaseSync} from 'node:sqlite';
import {lstatSync,realpathSync,statSync} from 'node:fs';
import {basename,dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

// One room-authority process per local accounts database. SQLite holds this
// writer lock on a separate sidecar, so the accounts DB remains writable.
export function claimMatchAuthority(path) {
 const absolute=resolve(path instanceof URL?fileURLToPath(path):path);
 let canonical;
 try{
  canonical=realpathSync(absolute);
  if(statSync(canonical).nlink!==1)throw Error('match_authority_hardlink_unsupported');
 }catch(error){
  if(error.code!=='ENOENT')throw error;
  let dangling=false;
  try{dangling=lstatSync(absolute).isSymbolicLink();}catch(cause){if(cause.code!=='ENOENT')throw cause;}
  if(dangling)throw Error('match_authority_dangling_symlink');
  canonical=join(realpathSync(dirname(absolute)),basename(absolute));
 }
 const lock=new DatabaseSync(canonical+'.match-authority.sqlite');
 try{
  lock.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE;');
 }catch(error){
  lock.close();
  if(error.errcode===5||error.errcode===6)throw Error('match_authority_in_use',{cause:error});
  throw error;
 }
 let live=true;
 return {path:canonical, close(){
  if(!live)return;live=false;
  try{lock.exec('ROLLBACK');}finally{lock.close();}
 }};
}
