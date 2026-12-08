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
test('ranked lobby is absent by default and cannot opt in behind current hosted modes',async t=>{
 const callbacks={rankedReadProfile:()=>null,rankedStart:()=>null};
 assert.throws(()=>makeUnifiedServer({localRanked:true}),/ranked_requires_explicit_owned_loopback/);
 for(const incompatible of [{temporaryAccounts:true},{requestGate(){}},{secureCookies:true},
  {publicOrigin:'https://example.test'},{localPinnedUi:true}])
  assert.throws(()=>makeUnifiedServer({localRanked:true,...callbacks,...incompatible}),/ranked_requires_explicit_owned_loopback/);
 const root=await launch(t,callbacks);
 assert.doesNotMatch(await (await fetch(root)).text(),/id="ranked-lobby"/);
 assert.equal((await fetch(root+'/ranked-lobby.mjs')).status,404);
 assert.equal((await fetch(root+'/ranked/status')).status,404);
});
test('explicit direct loopback ranked login routes never appear with forwarding headers',async t=>{
 const root=await launch(t,{localRanked:true,rankedReadProfile:()=>null,rankedStart:()=>null});
 const forwarded={headers:{forwarded:'proto=http;host=127.0.0.1'}};
 assert.match(await (await fetch(root)).text(),/id="ranked-lobby"/);
 assert.doesNotMatch(await (await fetch(root,forwarded)).text(),/id="ranked-lobby"/);
 assert.equal((await fetch(root+'/ranked-lobby.mjs',forwarded)).status,404);
 assert.equal((await fetch(root+'/ranked/status',forwarded)).status,404);
 assert.equal((await (await fetch(root+'/ranked/status')).json()).state,'guest');
});
