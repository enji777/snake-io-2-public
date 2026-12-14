import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makePublicBeta} from '../deploy/public-beta.mjs';
import {makeStaging,digest} from '../staging/render.mjs';

async function boot(t,server){
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>server.stop());
 return 'http://127.0.0.1:'+server.address().port;
}
test('local public beta opens the game and guest board without a gate, and keeps the temporary account warning',async t=>{
 const base=await boot(t,makePublicBeta({secure:false}));
 const response=await fetch(base+'/');assert.equal(response.status,200);
 const page=await response.text();
 assert.match(page,/<a href="\/leaderboard">Таблица лидеров<\/a>/);
 assert.match(page,/Открытая бета\. Аккаунты/);
 assert.equal((await fetch(base+'/health')).status,200);
 const list=await fetch(base+'/leaderboard');assert.equal(list.status,200);
 assert.match(await list.text(),/Таблица лидеров/);
 const script=await fetch(base+'/leaderboard.js');assert.match(script.headers.get('content-type'),/javascript/);
 assert.deepEqual((await (await fetch(base+'/api/account/leaderboard')).json()).rows,[]);
});
test('existing closed entrypoint exposes no guest leaderboard before or after gate authentication',async t=>{
 const pass='synthetic-suite-only';
 const base=await boot(t,makeStaging({secure:false,codeHash:digest(pass)}));
 const guest=await fetch(base+'/api/account/leaderboard');
 assert.equal(guest.status,401);
 const login=await fetch(base+'/access',{method:'POST',redirect:'manual',
  body:new URLSearchParams({code:pass})});
 assert.equal(login.status,303);
 const cookie=login.headers.get('set-cookie').split(';',1)[0];
 const get=path=>fetch(base+path,{headers:{cookie}});
 assert.equal((await get('/api/account/leaderboard')).status,404);
 assert.equal((await get('/leaderboard')).status,404);
 const closedHome=await (await get('/')).text();
 assert.doesNotMatch(closedHome,/<a href="\/leaderboard">/);
 assert.doesNotMatch(closedHome,/Это может случиться и без обновления игры\./);
});

test('the open beta explains restarts without implying loss in durable or closed builds',async t=>{
 const root=await mkdtemp(join(tmpdir(),'snake-public-notice-'));
 let durable;
 try{
  const memory=await boot(t,makePublicBeta({secure:false}));
  durable=makePublicBeta({secure:false,dbPath:join(root,'local.sqlite')});
  durable.listen(0,'127.0.0.1');await once(durable,'listening');
  const persisted='http://127.0.0.1:'+durable.address().port;
  for(const [path,phrase] of [['/','id="temporary-accounts"'],['/profile','id="temporary-profile-warning"'],['/progress','id="beta-storage-note"'],['/leaderboard','id="beta-storage-note"']]){
   const ephemeral=await fetch(memory+path),persistent=await fetch(persisted+path);
   assert.equal(ephemeral.status,200);assert.equal(persistent.status,200);
   const html=await ephemeral.text();
   assert.ok(html.includes(phrase));
   assert.match(html,/Это может случиться и без обновления игры\./);
   const durableHtml=await persistent.text();
   assert.ok(!durableHtml.includes(phrase));
   assert.doesNotMatch(durableHtml,/Это может случиться и без обновления игры\./);
  }
 }finally{
  await durable?.stop();
  await rm(root,{force:true,recursive:true});
 }
});
