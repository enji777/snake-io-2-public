import {once} from 'node:events';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makeUnifiedServer} from '../server.mjs';

const team={localClans:true,localClanScrimmage:true,localClanTeamPlay:true};
test('durable team history is separately gated and cannot opt into in-memory game storage',async()=>{
 assert.throws(()=>makeUnifiedServer({...team,localClanTeamHistory:true,dbPath:':memory:'}),
  /clan_team_history_requires_owned_file/);
 const plain=makeUnifiedServer(team);
 try{
  const ready=once(plain,'listening');plain.listen(0,'127.0.0.1');await ready;
  const root='http://127.0.0.1:'+plain.address().port;
  assert.equal((await fetch(root+'/clan-play/history')).status,404);
  assert.doesNotMatch(await (await fetch(root)).text(),/<section id="clan-team-play" data-clan-team-history/);
 }finally{await plain.stop();}
});
test('owned file-backed team history is private and has no row for a fresh participant',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'snake-team-history-gate-'));
 let app;
 try{
  app=makeUnifiedServer({...team,localClanTeamHistory:true,dbPath:join(dir,'synthetic.sqlite')});
  const ready=once(app,'listening');app.listen(0,'127.0.0.1');await ready;
  const root='http://127.0.0.1:'+app.address().port;
  assert.match(await (await fetch(root)).text(),/<section id="clan-team-play" data-clan-team-history/);
  assert.deepEqual(await (await fetch(root+'/clan-play/history')).json(),{accountId:null,match:null});
  const response=await fetch(root+'/api/account/register',{method:'POST',
   headers:{Origin:root,'Content-Type':'application/json'},
   body:JSON.stringify({username:'TeamHistoryScope',password:'local-history-fixture'})});
  assert.equal(response.status,201);
  const {id}=await response.json(),cookie=response.headers.getSetCookie()[0].split(';')[0];
  const scoped=await fetch(root+'/clan-play/history',{headers:{Cookie:cookie,'X-Snake-Account-Id':String(id)}});
  assert.equal(scoped.status,200);
  assert.deepEqual(await scoped.json(),{accountId:id,match:null});
  const mismatch=await fetch(root+'/clan-play/history',{headers:{Cookie:cookie,'X-Snake-Account-Id':String(id+1)}});
  assert.equal(mismatch.status,409);
 }finally{await app?.stop();await rm(dir,{recursive:true,force:true});}
});
