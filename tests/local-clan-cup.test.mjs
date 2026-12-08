import {once} from 'node:events';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makeUnifiedServer} from '../server.mjs';

const team={localClans:true,localClanScrimmage:true,localClanTeamPlay:true};
test('clan cup requires owned file-backed team history and stays hidden by default',async()=>{
 assert.throws(()=>makeUnifiedServer({...team,localClanCup:true}),/clan_cup_requires_owned_clan_history/);
 assert.throws(()=>makeUnifiedServer({...team,localClanCup:true,localClanTeamHistory:true,dbPath:':memory:'}),
  /clan_team_history_requires_owned_file/);
 const plain=makeUnifiedServer(team);
 try{
  const ready=once(plain,'listening');plain.listen(0,'127.0.0.1');await ready;
  const root='http://127.0.0.1:'+plain.address().port;
  assert.equal((await fetch(root+'/clan-cup/status')).status,404);
  assert.equal((await fetch(root+'/clan-cup.mjs')).status,404);
  assert.doesNotMatch(await (await fetch(root)).text(),/id="clan-cup"/);
 }finally{await plain.stop();}
});
test('owned clan cup serves authenticated empty bracket and no entry for unaffiliated player',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'snake-local-cup-'));
 let app;
 try{
  app=makeUnifiedServer({...team,localClanCup:true,localClanTeamHistory:true,dbPath:join(folder,'accounts.sqlite')});
  const ready=once(app,'listening');app.listen(0,'127.0.0.1');await ready;
  const root='http://127.0.0.1:'+app.address().port;
  assert.match(await (await fetch(root)).text(),/id="clan-cup"/);
  assert.equal((await fetch(root+'/clan-cup.mjs')).status,200);
  assert.equal((await fetch(root+'/clan-cup.css')).status,200);
  assert.equal((await fetch(root+'/clan-cup/consent')).status,404);
  assert.doesNotMatch(await (await fetch(root)).text(),/data-clan-cup-consent/);
  assert.equal((await fetch(root+'/clan-cup/status')).status,401);
  const auth=await fetch(root+'/api/account/register',{method:'POST',
   headers:{Origin:root,'Content-Type':'application/json'},
   body:JSON.stringify({username:'CupFreshUser',password:'local-cup-fixture'})});
  assert.equal(auth.status,201);
  const {id}=await auth.json(),cookie=auth.headers.getSetCookie()[0].split(';')[0];
  const headers={Cookie:cookie,'X-Snake-Account-Id':String(id)};
  const read=await fetch(root+'/clan-cup/status',{headers});
  assert.equal(read.status,200);
  assert.equal(read.headers.get('cache-control'),'no-store');
  assert.deepEqual(await read.json(),{accountId:id,state:'registration',registered:0,capacity:4,
   canRegister:false,teammates:[],myEntry:null,bracket:[]});
  const write=await fetch(root+'/clan-cup/register',{method:'POST',
   headers:{...headers,Origin:root,'Content-Type':'application/json'},body:JSON.stringify({teammate:'CupOtherUser'})});
  assert.equal(write.status,403);
  assert.deepEqual(await write.json(),{error:'clan_owner_required'});
 }finally{await app?.stop();await rm(folder,{recursive:true,force:true});}
});

test('captain consent is separately gated and does not invent an eligible signed challenge',async()=>{
 assert.throws(()=>makeUnifiedServer({...team,localClanCupConsent:true}),/clan_cup_consent_requires_cup/);
 const folder=await mkdtemp(join(tmpdir(),'snake-local-cup-consent-'));
 let app;
 try{
  app=makeUnifiedServer({...team,localClanCup:true,localClanCupConsent:true,localClanTeamHistory:true,
   dbPath:join(folder,'accounts.sqlite')});
  const ready=once(app,'listening');app.listen(0,'127.0.0.1');await ready;
  const root='http://127.0.0.1:'+app.address().port;
  assert.match(await (await fetch(root)).text(),/id="clan-cup" data-clan-cup-consent/);
  assert.equal((await fetch(root+'/clan-cup/consent')).status,401);
  const auth=await fetch(root+'/api/account/register',{method:'POST',
   headers:{Origin:root,'Content-Type':'application/json'},
   body:JSON.stringify({username:'CupNoChallenge',password:'local-cup-consent-fixture'})});
  assert.equal(auth.status,201);
  const {id}=await auth.json(),cookie=auth.headers.getSetCookie()[0].split(';')[0];
  const headers={Cookie:cookie,'X-Snake-Account-Id':String(id)};
  const read=await fetch(root+'/clan-cup/consent',{headers});
  assert.equal(read.status,200);
  assert.deepEqual(await read.json(),{accountId:id,consent:null});
  const write=await fetch(root+'/clan-cup/consent',{method:'POST',
   headers:{...headers,Origin:root,'Content-Type':'application/json'},
   body:JSON.stringify({game:1,challengeId:'01234567-89ab-cdef-0123-456789abcdef'})});
  assert.equal(write.status,409);
  assert.deepEqual(await write.json(),{error:'clan_cup_consent_unavailable'});
 }finally{await app?.stop();await rm(folder,{recursive:true,force:true});}
});
