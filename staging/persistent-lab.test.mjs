import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,readdir,rm,symlink,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {makeStaging,digest} from './render.mjs';
import {makePersistentStagingLab} from './persistent-lab.mjs';

const pass='synthetic-stage-lab-code-10';
const session={username:'Gated_Backup_QA',password:'only-a-test-durable-lab-credential-749'};
const publicOrigin='https://127.0.0.1:39155';
const storage='snake-stage-lab.sqlite',marker='.snake-owned-stage-lab';
async function directory(t,{marked=true}={}){
 const dir=await mkdtemp(join(tmpdir(),'snake-stage-lab-owned-'));
 t.after(()=>rm(dir,{force:true,recursive:true}));
 if(marked)await writeFile(join(dir,marker),'snake-owned-stage-lab-v1\n',{mode:0o600});
 return dir;
}
function create(directory,origin=publicOrigin){return makePersistentStagingLab({directory,codeHash:digest(pass),publicOrigin:origin});}
async function boot(s){
 s.listen(0,'127.0.0.1');await once(s,'listening');
 const base='http://127.0.0.1:'+s.address().port;
 const call=(path,{cookie,data,form,origin}={})=>fetch(base+path,{
  method:data||form?'POST':'GET',redirect:'manual',signal:AbortSignal.timeout(6000),
  headers:{...(cookie?{cookie}:{}),...(origin?{origin}:{}),...(data?{'content-type':'application/json'}:{})},
  body:data?JSON.stringify(data):form?new URLSearchParams(form):undefined});
 return {call};
}
const cookie=r=>r.headers.get('set-cookie').split(';',1)[0];

test('persistent gated lab will not touch an unmarked directory or bind a nonlocal Host',async t=>{
 const dir=await directory(t,{marked:false});
 for(const origin of ['http://127.0.0.1:39155','https://invalid.example:39155','https://127.0.0.1:39155/path'])
  assert.throws(()=>create(dir,origin),{message:'owned_stage_lab_tls_origin_required'});
 assert.throws(()=>create(dir),{message:'owned_stage_lab_marker_required'});
 assert.deepEqual(await readdir(dir),[]);
 await writeFile(join(dir,marker),'snake-owned-stage-lab-v1\n',{mode:0o600});
 await writeFile(join(dir,'not-a-lab-file'),'synthetic user content');
 assert.throws(()=>create(dir),{message:'owned_stage_lab_file_unsafe'});
 await rm(join(dir,'not-a-lab-file'));
 if(process.platform!=='win32'){
  await symlink(join(dir,'never-touch.sqlite'),join(dir,storage));
  assert.throws(()=>create(dir),{message:'owned_stage_lab_file_unsafe'});
  await rm(join(dir,storage));
 }
 const lab=create(dir);t.after(()=>lab.stop());
 assert.throws(()=>lab.listen(0,'0.0.0.0'),{message:'owned_stage_lab_loopback_bind_required'});
 assert.throws(()=>lab.listen(0,'localhost'),{message:'owned_stage_lab_loopback_bind_required'});
 assert.equal(lab.listening,false);
});

test('separate stage lab preserves account purchases with a real SQLite restart; stock Render factory still ignores file options',async t=>{
 const dir=await directory(t);
 const initial=create(dir);t.after(()=>initial.stop());
 const {call}=await boot(initial);
 assert.equal((await call('/api/account/me')).status,401);
 let admitted=await call('/access',{form:{code:pass}});
 assert.equal(admitted.status,303);
 assert.match(admitted.headers.get('set-cookie'),/HttpOnly.*SameSite=Strict.*Secure/);
 let gate=cookie(admitted);
 assert.equal((await call('/api/account/register',{cookie:gate,data:session,origin:'https://remote.invalid'})).status,403);
 const registered=await call('/api/account/register',{cookie:gate,data:session,origin:publicOrigin});
 assert.equal(registered.status,201);
 assert.match(registered.headers.get('set-cookie'),/HttpOnly.*SameSite=Strict.*Secure/);
 const auth=gate+'; '+cookie(registered);
 assert.doesNotMatch(await (await call('/',{cookie:auth})).text(),/id="temporary-accounts"/);
 assert.equal((await call('/account-export-ui.mjs',{cookie:auth})).status,404);
 assert.equal((await call('/api/account/recovery/status',{cookie:auth})).status,404);
 const bought=await call('/api/account/buy',{cookie:auth,origin:publicOrigin,data:{itemId:'mint',requestId:'synthetic-lab-purchase-038'}});
 assert.equal(bought.status,200);
 assert.equal((await bought.json()).balance,40);
 assert.equal((await call('/api/account/equip',{cookie:auth,origin:publicOrigin,data:{itemId:'mint'}})).status,200);
 await initial.stop();
 assert.ok((await readdir(dir)).includes(storage));

 const restarted=create(dir);t.after(()=>restarted.stop());
 const second=(await boot(restarted)).call;
 admitted=await second('/access',{form:{code:pass}});assert.equal(admitted.status,303);gate=cookie(admitted);
 const login=await second('/api/account/login',{cookie:gate,data:session,origin:publicOrigin});
 assert.equal(login.status,200);
 const profile=await (await second('/api/account/me',{cookie:gate+'; '+cookie(login)})).json();
 assert.equal(profile.balance,40);assert.equal(profile.equipped,'mint');assert.deepEqual(profile.inventory,['mint']);
 await restarted.stop();

 const stock=makeStaging({codeHash:digest(pass),publicOrigin,dbPath:join(dir,storage),directory:dir,temporaryAccounts:false});
 t.after(()=>stock.stop());
 const third=(await boot(stock)).call;
 const stockGate=cookie(await third('/access',{form:{code:pass}}));
 assert.match(await (await third('/',{cookie:stockGate})).text(),/id="temporary-accounts"/);
 assert.equal((await third('/api/account/login',{cookie:stockGate,data:session,origin:publicOrigin})).status,401);
});
