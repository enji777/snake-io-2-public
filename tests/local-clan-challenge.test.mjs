import {once} from 'node:events';
import test from 'node:test';
import assert from 'node:assert/strict';
import {makeUnifiedServer} from '../server.mjs';

async function launch(t,config){
 const server=makeUnifiedServer(config);
 t.after(()=>server.stop());
 const ready=once(server,'listening');server.listen(0,'127.0.0.1');await ready;
 return 'http://127.0.0.1:'+server.address().port;
}
test('clan challenge flag is a separate local SQLite opt-in and does not change ordinary clans',async t=>{
 assert.throws(()=>makeUnifiedServer({localClanScrimmage:true}),/clan_challenges_require_verified_local_clans/);
 assert.throws(()=>makeUnifiedServer({localClanScrimmage:true,localClans:true,accounts:{}}),
  /clan_challenges_require_verified_local_clans/);
 const root=await launch(t,{localClans:true});
 const plain=await (await fetch(root+'/profile')).text();
 assert.match(plain,/id="clans"/);assert.doesNotMatch(plain,/id="clan-scrimmage"/);
 assert.equal((await fetch(root+'/api/account/clan/challenges')).status,404);
 assert.equal((await fetch(root+'/clan-scrimmage-panel.mjs')).status,404);
 assert.equal((await fetch(root+'/api/account/clan')).status,401);
});
test('direct loopback serves clan challenge controls without exposing them via a forwarded request',async t=>{
 const root=await launch(t,{localClans:true,localClanScrimmage:true});
 assert.match(await (await fetch(root+'/profile')).text(),/id="clan-scrimmage"/);
 assert.equal((await fetch(root+'/clan-scrimmage-panel.mjs')).status,200);
 assert.equal((await fetch(root+'/clan-scrimmage-panel.css')).headers.get('content-type'),'text/css; charset=utf-8');
 assert.equal((await fetch(root+'/api/account/clan/challenges')).status,401);
 const forwarded={headers:{Forwarded:'proto=http;host=127.0.0.1'}};
 assert.doesNotMatch(await (await fetch(root+'/profile',forwarded)).text(),/id="clan-scrimmage"/);
 assert.equal((await fetch(root+'/clan-scrimmage-panel.mjs',forwarded)).status,404);
 assert.equal((await fetch(root+'/api/account/clan/challenges',forwarded)).status,404);
});
