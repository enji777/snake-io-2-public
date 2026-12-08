import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,rm,writeFile,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {verifyLocalBuild} from '../checks/package/verify-local-build.mjs';

const hash=value=>createHash('sha256').update(value).digest('hex');
async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'змейка проверка '));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const sourceId='sha256:'+'1'.repeat(64);
 const items={'launcher.mjs':'launcher', 'package.json':'{}','online/public/client.js':'client',
  'RELEASE-MANIFEST.json':JSON.stringify({schema:'snake-local-release-v1',
   checksumsFile:'CHECKSUMS.sha256',sourceId,sourceFileCount:3})};
 await mkdir(join(root,'online','public'),{recursive:true});
 for(const [name,bytes] of Object.entries(items))await writeFile(join(root,name),bytes);
 const table=Object.entries(items).map(([name,value])=>hash(value)+'  '+name+'\n').join('');
 const checks=next=>writeFile(join(root,'CHECKSUMS.sha256'),next);
 await checks(table);
 return {root,sourceId,table,checks};
}
test('checks extracted bytes and does not include player data in its scope',async t=>{
 const x=await fixture(t); await mkdir(join(x.root,'data'));
 await writeFile(join(x.root,'data','saved.sqlite'),'untouched synthetic save');
 assert.deepEqual(await verifyLocalBuild(x.root),{checkedFiles:4,packageSourceId:x.sourceId});
});
test('reports modified and missing files',async t=>{
 const x=await fixture(t),name=join(x.root,'launcher.mjs');
 await writeFile(name,'changed');await assert.rejects(verifyLocalBuild(x.root),/не совпала: launcher\.mjs/);
 await rm(name);await assert.rejects(verifyLocalBuild(x.root),/Не найден.*launcher\.mjs/);
});
test('rejects invalid entries before reading a save, parent directory or case-folded duplicate',async t=>{
 const x=await fixture(t);
 for(const bad of ['data/save.sqlite','../launcher.mjs','online/./launcher.mjs','launcher.mjs.','LAUNCHER.MJS','online/CON.js']){
  await x.checks(x.table+hash('x')+'  '+bad+'\n');
  await assert.rejects(verifyLocalBuild(x.root),/Некорректный путь|Повторяющийся файл/);
 }
});
test('does not follow a linked file', {skip:process.platform==='win32'?'Windows symlinks may require privileges':false},async t=>{
 const x=await fixture(t),name=join(x.root,'launcher.mjs');
 await rm(name);await symlink(join(x.root,'package.json'),name);
 await assert.rejects(verifyLocalBuild(x.root),/файл без ссылок/);
});
