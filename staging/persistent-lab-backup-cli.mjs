import {backupOnlinePersistentStageLab,backupPersistentStageLab,restorePersistentStageLab} from './persistent-lab-backup.mjs';

const reasons=new Set([
 'match_authority_in_use','match_authority_dangling_symlink','match_authority_hardlink_unsupported',
 'owned_stage_lab_directory_required','owned_stage_lab_marker_required','owned_stage_lab_file_unsafe',
 'stage_lab_backup_path_invalid','stage_lab_backup_private_directory_required','stage_lab_backup_unsealed',
 'stage_lab_backup_file_invalid','stage_lab_backup_file_changed','stage_lab_backup_integrity',
 'stage_lab_backup_active_matches','stage_lab_backup_destination_exists','stage_lab_backup_checksum_required',
 'stage_lab_backup_target_not_empty','stage_lab_backup_checksum_mismatch',
 'stage_lab_backup_online_deadline','stage_lab_backup_online_wal_required',
]);
const help=[
 'Backup: node staging/persistent-lab-backup-cli.mjs --owned-backup <lab-dir> <new-private-file>',
 'Running local copy: node staging/persistent-lab-backup-cli.mjs --owned-online-backup <lab-dir> <new-private-file>',
 'Restore: node staging/persistent-lab-backup-cli.mjs --owned-restore <backup-file> <sha256> <empty-marked-lab-dir>',
].join('\n');
const [action,...parameters]=process.argv.slice(2);
if(action==='--help'&&parameters.length===0)console.log(help);
else if((['--owned-backup','--owned-online-backup'].includes(action)&&parameters.length===2)||(action==='--owned-restore'&&parameters.length===3)){
 try{
  if(action==='--owned-backup'){
   const [directory,outputFile]=parameters;
   const result=await backupPersistentStageLab({directory,outputFile});
   console.log(JSON.stringify({ok:true,sha256:result.sha256,bytes:result.bytes}));
  }else if(action==='--owned-online-backup'){
   const [directory,outputFile]=parameters;
   const start=performance.now();
   const result=await backupOnlinePersistentStageLab({directory,outputFile});
   console.log(JSON.stringify({ok:true,mode:'online-local-snapshot',sha256:result.sha256,
     bytes:result.bytes,activeMatchesOmitted:result.activeMatchesOmitted,
     pending:Number.isSafeInteger(result.pending)?result.pending:null,
     finished:Number.isSafeInteger(result.finished)?result.finished:null,
     elapsedMs:Math.round(performance.now()-start)}));
  }else{
   const [backupFile,expectedSha256,directory]=parameters;
   const result=await restorePersistentStageLab({backupFile,expectedSha256,directory});
   console.log(JSON.stringify({ok:true,restored:result.restored===true,sessionsRevoked:result.sessionsRevoked===true}));
  }
 }catch(error){
  console.error(JSON.stringify({ok:false,reason:reasons.has(error?.message)?error.message:'stage_lab_backup_unavailable'}));
  process.exitCode=1;
 }
}else{
 console.error(help);
 process.exitCode=2;
}
