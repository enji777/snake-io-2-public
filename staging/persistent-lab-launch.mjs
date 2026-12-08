import {closeSync,constants,fstatSync,lstatSync,openSync,readSync,writeSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {makePersistentStagingLab} from './persistent-lab.mjs';

const usage='Usage: node staging/persistent-lab-launch.mjs --owned-https-lab /private/marked/db PORT /private/cert.pem /private/key.pem [--wide]';
const PRIVATE_CODES=new Set(['owned_stage_lab_directory_required','owned_stage_lab_tls_origin_required',
 'owned_stage_lab_marker_required','owned_stage_lab_file_unsafe','owned_stage_lab_loopback_bind_required',
 'match_authority_in_use','match_authority_dangling_symlink','match_authority_hardlink_unsupported',
 'owned_stage_lab_tls_material_invalid','owned_stage_lab_tls_port_required','owned_stage_lab_tls_file_invalid','owned_stage_lab_code_hash_required',
 'EADDRINUSE','EACCES']);
function safeReason(error){return PRIVATE_CODES.has(error?.message)?error.message:
 PRIVATE_CODES.has(error?.code)?error.code:'owned_stage_lab_start_failed';}
function readPem(path,{privateKey=false}={}){
 const fail=()=>{throw Error('owned_stage_lab_tls_file_invalid');};
 if(!isAbsolute(path))fail();
 const before=lstatSync(path,{throwIfNoEntry:false});
 const owned=file=>file?.isFile()&&file.nlink===1&&file.size>=32&&file.size<=65536&&
  (!process.getuid||file.uid===process.getuid())&&(!privateKey||process.platform==='win32'||(file.mode&0o077)===0);
 const same=(x,y)=>x.dev===y.dev&&x.ino===y.ino&&x.size===y.size&&x.mtimeMs===y.mtimeMs&&x.ctimeMs===y.ctimeMs;
 if(!owned(before))fail();
 let fd;
 try{
  fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
  const file=fstatSync(fd);
  if(!owned(file)||!same(before,file))fail();
  const result=Buffer.alloc(file.size);
  for(let offset=0;offset<result.length;){
   const count=readSync(fd,result,offset,result.length-offset,offset);
   if(!count)fail();
   offset+=count;
  }
  if(!same(file,fstatSync(fd))||!same(file,lstatSync(path)))fail();
  return result;
 }catch{fail();}finally{if(fd!==undefined)closeSync(fd);}
}

const [mode,directory,rawPort,certFile,keyFile,extra,...trailing]=process.argv.slice(2);
if(mode==='--help'&&directory===undefined)console.log(usage);
else if(mode!=='--owned-https-lab'||!directory||!isAbsolute(directory)||
 !/^[1-9][0-9]{3,4}$/.test(rawPort??'')||Number(rawPort)<1024||Number(rawPort)>65535||
 !certFile||!keyFile||(extra!==undefined&&extra!=='--wide')||trailing.length){
 console.error(usage);process.exitCode=2;
}else{
 let server,shutdown;
 const close=({drain=false}={})=>shutdown??=(async()=>{
  let flushFinals=false,result=null;
  try{
   if(drain){
    result=await server.beginDrain({timeoutMs:85000});
    flushFinals=result.status==='drained';
    if(!flushFinals)process.exitCode=1;
   }
  }finally{if(server)await server.stop({flushFinals});}
  return result?.status??null;
 })();
 try{
  const codeHash=process.env.SNAKE_OWNED_LAB_CODE_SHA256;
  if(typeof codeHash!=='string'||codeHash.length!==64||/[^a-f0-9]/.test(codeHash))
   throw Error('owned_stage_lab_code_hash_required');
  process.umask(0o077);
  const cert=readPem(certFile),key=readPem(keyFile,{privateKey:true});
  const port=Number(rawPort),publicOrigin='https://127.0.0.1:'+port;
  server=makePersistentStagingLab({directory,codeHash,publicOrigin,tls:{key,cert},wideTraining:extra==='--wide'});
  await new Promise((resolve,reject)=>{
   function error(e){server.off('listening',ready);reject(e);}
   function ready(){server.off('error',error);resolve();}
   server.once('error',error);server.once('listening',ready);server.listen(port,'127.0.0.1');
  });
  const signal=()=>{
   if(shutdown)return;
   console.log('Закрываю вход в новые матчи. Уже начатые раунды пока продолжаются.');
   const limit=setTimeout(()=>{
    try{writeSync(2,'Истёк срок штатной остановки. Игра проверит незавершённые матчи при следующем запуске.\n');}catch{}
    process.exit(1);
   },90000);
   void close({drain:true}).then(status=>{
    if(status==='drained')console.log('Локальный сервер остановлен. Сохранённые итоги останутся в базе.');
    else if(status==='deadline')console.error('Не дождался завершения всех матчей. Игра проверит незавершённые раунды при следующем запуске.');
    else console.error('Не удалось подтвердить завершение всех матчей. Игра проверит сохранения при следующем запуске.');
   }).catch(()=>{console.error('owned_stage_lab_shutdown_failed');process.exitCode=1;})
    .finally(()=>{clearTimeout(limit);detach();});
  };
  const detach=()=>{process.off('SIGINT',signal);process.off('SIGTERM',signal);};
  process.on('SIGINT',signal);process.on('SIGTERM',signal);
  console.log('Змейка.io: '+publicOrigin+'/');
 }catch(e){
  try{await close();}catch{/* Error remains sanitized. */}
  console.error(safeReason(e));process.exitCode=1;
 }
}
