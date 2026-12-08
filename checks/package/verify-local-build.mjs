/** Check an extracted release without starting the game or touching save files. */
import {createHash} from 'node:crypto';
import {lstat,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const maxEntry=4*1024*1024,maxTotal=32*1024*1024,maxFiles=1500;
const tableName='CHECKSUMS.sha256',manifestName='RELEASE-MANIFEST.json';
const expectSource=['launcher.mjs','package.json','online/public/client.js'];
const blocked=new Set(['data','node_modules','.git','.codex','.agents','__pycache__']);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const issue=message=>{throw new Error(message);};

function safeParts(name){
 if(!/^[A-Za-z0-9._/-]{1,250}$/.test(name))issue('Некорректный путь в списке файлов.');
 const parts=name.split('/');
 if(parts.some(part=>!part||part.endsWith('.')||blocked.has(part.toLowerCase())||
   /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part)))
  issue('Некорректный путь в списке файлов.');
 return parts;
}
async function readEntry(root,name,maxBytes){
 let path=root;
 const parts=safeParts(name);
 for(const [index,part] of parts.entries()){
  path=join(path,part);
  const info=await lstat(path).catch(()=>issue('Не найден файл или каталог: '+name));
  const last=index===parts.length-1;
  if(info.isSymbolicLink()||(last?!info.isFile():!info.isDirectory()))
   issue('Ожидался файл без ссылок: '+name);
  if(last&&info.size>maxBytes)issue('Превышен размер файла: '+name);
 }
 const bytes=await readFile(path);
 if(bytes.length>maxBytes)issue('Превышен размер файла: '+name);
 return bytes;
}

export async function verifyLocalBuild(root){
 const rootStat=await lstat(root);
 if(!rootStat.isDirectory()||rootStat.isSymbolicLink())issue('Ожидалась распакованная папка сборки.');
 const table=(await readEntry(root,tableName,512*1024)).toString('utf8');
 const lines=table.split(/\r?\n/);if(lines.at(-1)==='')lines.pop();
 if(!lines.length||lines.length>maxFiles)issue('Некорректное число файлов.');
 const hashes=new Map(),seen=new Set();
 for(const line of lines){
  const found=/^([a-f0-9]{64}) {2}([A-Za-z0-9._/-]{1,250})$/.exec(line);
  if(!found)issue('Некорректная строка контрольных сумм.');
  const [,sum,name]=found,key=name.toLowerCase();
  safeParts(name);
  if(key===tableName.toLowerCase()||seen.has(key))issue('Повторяющийся файл в списке.');
  seen.add(key);hashes.set(name,sum);
 }
 if(!hashes.has(manifestName)||expectSource.some(name=>!hashes.has(name)))
  issue('В распакованной сборке отсутствуют обязательные файлы.');
 let total=0,manifest;
 for(const [name,sum] of hashes){
  const bytes=await readEntry(root,name,Math.min(maxEntry,maxTotal-total));
  total+=bytes.length;
  if(hash(bytes)!==sum)issue('Контрольная сумма не совпала: '+name);
  if(name===manifestName){
   try{manifest=JSON.parse(bytes.toString('utf8'));}
   catch{issue('Паспорт сборки повреждён.');}
  }
 }
 if(manifest?.schema!=='snake-local-release-v1'||manifest.checksumsFile!==tableName||
   !/^sha256:[a-f0-9]{64}$/.test(manifest.sourceId)||
   manifest.sourceFileCount!==hashes.size-1)
  issue('Паспорт сборки не совпадает со списком файлов.');
 return {checkedFiles:hashes.size,packageSourceId:manifest.sourceId};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{
  if(process.argv.length!==2)issue('Запусти проверку без аргументов из распакованной сборки.');
  const root=fileURLToPath(new URL('../../',import.meta.url));
  const {checkedFiles,packageSourceId}=await verifyLocalBuild(root);
  console.log('Сборка совпадает со списком контрольных сумм. Проверено файлов: '+checkedFiles);
  console.log('Код сборки из паспорта: '+packageSourceId);
 }catch(error){console.error('Проверка не пройдена: '+error.message);process.exitCode=1;}
}
