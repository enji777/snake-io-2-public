import {once} from 'node:events';
import test from 'node:test';
import assert from 'node:assert/strict';
import {makeUnifiedServer} from '../server.mjs';

async function local(t,config){
 const server=makeUnifiedServer(config);
 t.after(()=>server.stop());
 const ready=once(server,'listening');
 server.listen(0,'127.0.0.1');
 await ready;
 return `http://127.0.0.1:${server.address().port}`;
}

test('clan experiment stays absent by default and rejects hosted account modes',async t=>{
 for(const incompatible of [{temporaryAccounts:true},{requestGate(){}},{secureCookies:true},
  {publicOrigin:'https://example.test'},{accounts:{}}])
   assert.throws(()=>makeUnifiedServer({localClans:true,...incompatible}),/clans_require_explicit_owned_loopback/);
 const root=await local(t,{});
 const profile=await (await fetch(root+'/profile')).text();
 assert.doesNotMatch(profile,/<section[^>]*id="clans"|src="\/clans-ui\.mjs"/);
 assert.equal((await fetch(root+'/clans-ui.mjs')).status,404);
 assert.equal((await fetch(root+'/api/account/clan')).status,404);
});

test('direct owned loopback clan UI matches the separately gated profile module',async t=>{
 const root=await local(t,{localClans:true});
 const profile=await (await fetch(root+'/profile?embed=1')).text();
 assert.match(profile,/id="clans"/);
 assert.match(profile,/src="\/clans-ui\.mjs"/);
 const mod=await fetch(root+'/clans-ui.mjs');
 assert.equal(mod.status,200);
 assert.match(mod.headers.get('content-type'),/^text\/javascript/);
 assert.equal((await fetch(root+'/api/account/clan')).status,401);
 const forwarded={headers:{forwarded:'proto=http;host=127.0.0.1'}};
 assert.doesNotMatch(await (await fetch(root+'/profile',forwarded)).text(),/id="clans"/);
 assert.equal((await fetch(root+'/clans-ui.mjs',forwarded)).status,404);
 assert.equal((await fetch(root+'/api/account/clan',forwarded)).status,404);
});
