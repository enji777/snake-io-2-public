import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {cp,lstat,mkdir,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join,relative,sep} from 'node:path';
import {fileURLToPath} from 'node:url';

const source=dirname(dirname(fileURLToPath(import.meta.url)));

async function isolated(t){
 const root=await mkdtemp(join(tmpdir(),'snake-launcher-bad-data-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const project=join(root,'isolated game'),cwd=join(root,'other cwd');
 await mkdir(cwd);
 await cp(source,project,{recursive:true,filter:path=>
  !relative(source,path).split(sep).some(part=>['.git','node_modules','data','__pycache__'].includes(part))});
 return {project,cwd,data:join(project,'data')};
}

function requireStartupFailure({project,cwd},diagnostic){
 const run=spawnSync(process.execPath,[join(project,'launcher.mjs')],{
  cwd,env:{...process.env,PORT:'0',SNAKE_NO_OPEN:'1'},
  encoding:'utf8',timeout:8000,killSignal:'SIGKILL',maxBuffer:128*1024,
 });
 assert.ifError(run.error);
 assert.equal(run.signal,null,'launcher must exit by itself');
 assert.equal(run.status,1,'launcher must report failure');
 assert.match(run.stderr,/Не удалось запустить игру:/);
 assert.match(run.stderr,diagnostic);
 assert.doesNotMatch(run.stdout,/Змейка\.io готова|http:\/\/127\.0\.0\.1:\d+\//);
 assert.doesNotMatch(run.stderr,/Змейка\.io готова|http:\/\/127\.0\.0\.1:\d+\//);
}

async function fileIdentity(path){
 const info=await lstat(path);
 assert.equal(info.isFile(),true,'pre-existing path must remain a regular file');
 return {device:info.dev,inode:info.ino};
}

test('launcher refuses a project data path that is a file and leaves it intact',async t=>{
 const place=await isolated(t);
 const original=Buffer.from('synthetic file in place of data directory\n','utf8');
 await writeFile(place.data,original,{flag:'wx'});
 const before=await fileIdentity(place.data);
 requireStartupFailure(place,/EEXIST|ENOTDIR/);
 assert.deepEqual(await fileIdentity(place.data),before);
 assert.deepEqual(await readFile(place.data),original);
 assert.deepEqual(await readdir(place.cwd),[],'no fallback data in the foreign directory');
});

test('launcher refuses a pre-existing malformed SQLite file instead of replacing its bytes',async t=>{
 const place=await isolated(t);
 await mkdir(place.data);
 const sqlite=join(place.data,'snake-accounts.sqlite');
 // SQLite's magic string followed by an intentionally invalid header/page.
 const original=Buffer.alloc(4096,0xa5);
 original.write('SQLite format 3\0',0,'binary');
 await writeFile(sqlite,original,{flag:'wx'});
 const before=await fileIdentity(sqlite);
 requireStartupFailure(place,/file is not a database|database disk image is malformed|SQLITE_NOTADB|SQLITE_CORRUPT/i);
 assert.deepEqual(await fileIdentity(sqlite),before);
 assert.deepEqual(await readFile(sqlite),original);
 // A separate authority-lock sidecar may be allocated before SQLite rejects
 // the primary. Do not equate that with creation or replacement of a primary.
 const entries=await readdir(place.data);
 assert.ok(entries.every(file=>['snake-accounts.sqlite','snake-accounts.sqlite.match-authority.sqlite','launcher-instance-v1.sqlite'].includes(file)),entries.join(','));
 assert.deepEqual(await readdir(place.cwd),[],'no fallback database in the foreign directory');
});
