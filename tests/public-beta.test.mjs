import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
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
 assert.doesNotMatch(await (await get('/')).text(),/<a href="\/leaderboard">/);
});
