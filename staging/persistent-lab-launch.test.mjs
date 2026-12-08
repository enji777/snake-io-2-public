import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {chmod,mkdtemp,readdir,rm,writeFile,symlink} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

const cli=fileURLToPath(new URL('./persistent-lab-launch.mjs',import.meta.url));
function run(args,hash){
 const env={...process.env};
 if(hash===undefined)delete env.SNAKE_OWNED_LAB_CODE_SHA256;else env.SNAKE_OWNED_LAB_CODE_SHA256=hash;
 const r=spawnSync(process.execPath,[cli,...args],{env,encoding:'utf8',timeout:6500});
 assert.ifError(r.error);assert.equal(r.signal,null);return r;
}

test('loopback TLS CLI requires an explicit invocation and never leaks secret data in errors',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'snake-owned-tls-cli-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const cert=join(dir,'secret-path-cert.pem'),key=join(dir,'secret-path-key.pem');
 const args=['--owned-https-lab',dir,'39155',cert,key];
 const help=run(['--help']);assert.equal(help.status,0);assert.match(help.stdout,/--owned-https-lab/);
 const unsafe=run([...args,'--public']);assert.equal(unsafe.status,2);
 const badHash=run(args,'credential-material-not-printed');assert.equal(badHash.status,1);
 assert.match(badHash.stderr,/owned_stage_lab_code_hash_required/);
 assert.doesNotMatch(badHash.stderr,/credential-material-not-printed|secret-path/);
 assert.deepEqual(await readdir(dir),[]);
});

test('loopback TLS CLI rejects linked or insufficiently private key files before creating a database',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'snake-owned-tls-keys-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const cert=join(dir,'fixture-cert.pem'),key=join(dir,'fixture-key.pem'),link=join(dir,'not-allowed-link.pem');
 const attrs={mode:0o600};
 await writeFile(cert,'synthetic only, not a real certificate or secret credential',attrs);
 await writeFile(key,'synthetic only, not a real private key or secret credential',{mode:0o644});
 const hash=createHash('sha256').update('synthetic-stage-lab-entry-code').digest('hex');
 if(process.platform!=='win32'){
  const paths=['--owned-https-lab',dir,'39155',cert,key];
  const r=run(paths,hash);assert.equal(r.status,1);assert.match(r.stderr,/owned_stage_lab_tls_file_invalid/);
  await symlink(cert,link);
  const old=run(['--owned-https-lab',dir,'39155',link,key],hash);
  assert.equal(old.status,1);assert.match(old.stderr,/owned_stage_lab_tls_file_invalid/);
 }
 await chmod(key,0o600);
 await writeFile(join(dir,'.snake-owned-stage-lab'),'snake-owned-stage-lab-v1\n',{mode:0o600});
 const invalidPem=run(['--owned-https-lab',dir,'39155',cert,key],hash);
 assert.equal(invalidPem.status,1);
 assert.match(invalidPem.stderr,/owned_stage_lab_tls_material_invalid/);
 assert.doesNotMatch(invalidPem.stderr,/synthetic only|fixture-key/);
 assert.equal((await readdir(dir)).some(n=>n.includes('.sqlite')),false);
});
