import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createAccounts } from './accounts.mjs';
import { scryptSync } from 'node:crypto';
import { PASSWORD_KDF } from './password-kdf.mjs';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';

async function boot(t,{ dbPath, now, secureCookies, onError, publicOrigin, sessionRevocationEnabled }={}) {
  const accounts=createAccounts({dbPath,now,secureCookies,onError,publicOrigin,sessionRevocationEnabled});
  const server=createServer(async(req,res)=>{
    if(!await accounts.handle(req,res)){res.writeHead(404);res.end()}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let closed=false;
  async function close(){if(closed)return;closed=true;await new Promise(resolve=>server.close(resolve));accounts.close()}
  t.after(close);
  const url='http://127.0.0.1:'+server.address().port;
  const send=async(path,{data,cookie,headers={}}={})=>{
    const response=await fetch(url+'/api/account/'+path,{method:data===undefined?'GET':'POST',headers:{...(data===undefined?{}:{'content-type':'application/json'}),...(cookie?{cookie}:{}),...headers},body:data===undefined?undefined:JSON.stringify(data)});
    return {code:response.status, data:await response.json(), cookie:response.headers.get('set-cookie'),cache:response.headers.get('cache-control')};
  };
  return {accounts,send,close};
}
const creds={username:'Mech_One',password:'powerful unique test password'};
const cookiePart=r=>r.cookie.split(';')[0];
test('register, session, login, logout, case-insensitive name',async t=>{
  const {send}=await boot(t);
  assert.equal((await send('me')).code,401);
  const a=await send('register',{data:creds});
  assert.equal(a.code,201);
  assert.equal(a.data.balance,100);
  assert.deepEqual(a.data.inventory,[]);
  assert.match(a.cookie,/HttpOnly; SameSite=Strict/);
  const cookie=cookiePart(a);
  assert.deepEqual((await send('me',{cookie})).data,a.data);
  assert.equal((await send('register',{data:{...creds,username:'MECH_ONE'}})).code,409);
  assert.equal((await send('login',{data:{...creds,password:'different password'}})).code,401);
  const login=await send('login',{data:{...creds,username:'mech_one'},cookie});
  assert.equal(login.code,200);
  assert.notEqual(cookiePart(login),cookie);
  assert.equal((await send('me',{cookie})).code,401);
  const active=cookiePart(login);
  assert.equal((await send('logout',{data:{},cookie:active})).code,200);
  assert.equal((await send('me',{cookie:active})).code,401);
});
test('SQLite registration rejects five characters and permits signing in with exactly six',async t=>{
  const {send}=await boot(t);
  const username='Six_Character_SQLite',password='Sn4k-e';
  const short=await send('register',{data:{username,password:password.slice(0,5)}});
  assert.equal(short.code,400);
  assert.deepEqual(short.data,{error:'invalid_credentials_format'});
  assert.equal(short.cookie,null);
  const registered=await send('register',{data:{username,password}});
  assert.equal(registered.code,201);
  assert.equal(registered.data.balance,100);
  assert.equal((await send('login',{data:{username,password:'Sn4k-f'}})).code,401);
  const loggedIn=await send('login',{data:{username,password}});
  assert.equal(loggedIn.code,200);
  assert.equal(loggedIn.data.id,registered.data.id);
  assert.deepEqual((await send('me',{cookie:cookiePart(loggedIn)})).data,registered.data);
});
test('server-priced purchase, atomic concurrent attempts, replay and equip',async t=>{
  const {send}=await boot(t);
  const a=await send('register',{data:creds});const cookie=cookiePart(a);
  assert.equal((await send('catalog')).data.items.find(x=>x.id==='mint').price,60);
  assert.equal((await send('equip',{data:{itemId:'mint'},cookie})).data.error,'not_owned');
  const data={itemId:'mint',requestId:'purchase-001',price:1,coins:900};
  const v=await Promise.all([send('buy',{data,cookie}),send('buy',{data,cookie})]);
  assert.deepEqual(v.map(r=>r.data.applied).sort(),[false,true]);
  assert.equal(v[0].data.balance,40);
  assert.deepEqual(v[0].data.inventory,['mint']);
  assert.equal((await send('buy',{data:{...data,itemId:'sunset'},cookie})).data.error,'purchase_key_conflict');
  assert.equal((await send('buy',{data:{itemId:'mint',requestId:'purchase-002'},cookie})).data.error,'already_owned');
  assert.equal((await send('buy',{data:{itemId:'sunset',requestId:'purchase-003'},cookie})).data.error,'insufficient_coins');
  assert.equal((await send('equip',{data:{itemId:'mint'},cookie})).data.equipped,'mint');
  assert.equal((await send('equip',{data:{itemId:null},cookie})).data.equipped,null);
});
test('restart persists wallet and hashed secrets; trusted award is idempotent',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'snake-accounts-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const dbPath=join(dir,'test.sqlite');const a=await boot(t,{dbPath});
  const r=await a.send('register',{data:creds});const cookie=cookiePart(r);
  assert.equal((await a.send('award',{data:{coins:50},cookie})).code,404);
  assert.deepEqual(a.accounts.awardMatch({userId:r.data.id,matchId:'match-won-1',coins:50}),{applied:true,balance:150});
  assert.deepEqual(a.accounts.awardMatch({userId:r.data.id,matchId:'match-won-1',coins:50}),{applied:false,balance:150});
  assert.throws(()=>a.accounts.awardMatch({userId:r.data.id,matchId:'match-won-1',coins:51}),/award_conflict/);
  assert.throws(()=>a.accounts.awardMatch({userId:r.data.id,matchId:'match-won-2',coins:-1}),/invalid_match_award/);
  const inspector=new DatabaseSync(dbPath,{readOnly:true});
  assert.match(inspector.prepare('SELECT verifier FROM accounts').get().verifier,/^[0-9a-f]{128}$/);
  assert.equal(inspector.prepare('SELECT password_kdf FROM accounts').get().password_kdf,PASSWORD_KDF);
  assert.notEqual(inspector.prepare('SELECT token_digest FROM sessions').get().token_digest,cookie.split('=')[1]);
  inspector.close();
  await a.close();
  const b=await boot(t,{dbPath});
  assert.equal((await b.send('me',{cookie})).data.balance,150);
  const purchased=await b.send('buy',{data:{itemId:'nebula',requestId:'purchase-004'},cookie});
  assert.equal(purchased.data.balance,0);
  assert.deepEqual(purchased.data.inventory,['nebula']);
});
test('sessions expire; secure cookies and same-origin mutation checks',async t=>{
  let time=100000;
  const {send}=await boot(t,{now:()=>time,secureCookies:true});
  const bad=await send('register',{data:creds,headers:{origin:'https://other.invalid'}});
  assert.equal(bad.code,403);
  const r=await send('register',{data:creds});
  assert.match(r.cookie,/; Secure$/);
  const cookie=cookiePart(r);
  assert.equal((await send('me',{cookie})).code,200);
  time+=8*86400000;
  assert.equal((await send('me',{cookie})).code,401);
});

test('legacy SQLite opens additively, tags once on success and keeps profile and sessions',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'snake-kdf-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const dbPath=join(dir,'legacy.sqlite');
  const first=await boot(t,{dbPath});
  const registered=await first.send('register',{data:creds});
  const oldCookie=cookiePart(registered),id=registered.data.id;
  assert.equal((await first.send('buy',{cookie:oldCookie,data:{itemId:'mint',requestId:'kdf-legacy-purchase'}})).code,200);
  assert.equal((await first.send('equip',{cookie:oldCookie,data:{itemId:'mint'}})).code,200);
  const oldProfile=(await first.send('me',{cookie:oldCookie})).data;
  await first.close();
  const oldCredentials={username:creds.username,password:'🗝'.repeat(6)};
  const salt='179fe353cd49ea712b7a05f32610a6a4';
  const verifier=scryptSync(oldCredentials.password,Buffer.from(salt,'hex'),64).toString('hex');
  const inspector=new DatabaseSync(dbPath);t.after(()=>inspector.close());
  inspector.exec('ALTER TABLE accounts DROP COLUMN password_kdf');
  inspector.prepare('UPDATE accounts SET salt=?,verifier=? WHERE id=?').run(salt,verifier,id);
  const errors=[];
  const {send}=await boot(t,{dbPath,onError:error=>errors.push(error.message)});
  const credential=()=>({...inspector.prepare('SELECT salt,verifier,password_kdf FROM accounts WHERE id=?').get(id)});
  assert.deepEqual(credential(),{salt,verifier,password_kdf:null});
  assert.deepEqual((await send('me',{cookie:oldCookie})).data,oldProfile);
  const failure=await send('login',{data:{...oldCredentials,password:'actually wrong password'}});
  assert.equal(failure.code,401);
  assert.deepEqual(failure.data,{error:'invalid_credentials'});
  assert.equal(credential().password_kdf,null);

  // The verifier marker and the new session must commit or roll back together.
  inspector.exec("CREATE TRIGGER reject_login_session BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT,'synthetic-private-log-value'); END");
  const failedWrite=await send('login',{data:oldCredentials,cookie:oldCookie});
  assert.equal(failedWrite.code,500);
  assert.deepEqual(failedWrite.data,{error:'internal_error'});
  assert.equal(failedWrite.cookie,null);
  assert.deepEqual(errors,['account_auth_failed']);
  assert.equal(credential().password_kdf,null);
  assert.equal((await send('me',{cookie:oldCookie})).code,200);
  inspector.exec('DROP TRIGGER reject_login_session');
  inspector.exec("CREATE TABLE tags(count INTEGER NOT NULL); INSERT INTO tags VALUES(0); CREATE TRIGGER count_kdf_tags AFTER UPDATE OF password_kdf ON accounts BEGIN UPDATE tags SET count=count+1; END");

  const parallel=await Promise.all([send('login',{data:oldCredentials}),send('login',{data:oldCredentials})]);
  for(const response of parallel){
    assert.equal(response.code,200);
    assert.deepEqual(response.data,oldProfile);
    assert.equal((await send('me',{cookie:cookiePart(response)})).code,200);
  }
  assert.notEqual(cookiePart(parallel[0]),cookiePart(parallel[1]));
  assert.equal((await send('me',{cookie:oldCookie})).code,200);
  assert.equal((await send('login',{data:oldCredentials})).code,200);
  assert.equal(inspector.prepare('SELECT count FROM tags').get().count,1);
  assert.deepEqual(credential(),{salt,verifier,password_kdf:PASSWORD_KDF});
  inspector.prepare('UPDATE accounts SET verifier=? WHERE id=?').run('damaged',id);
  assert.deepEqual(await send('login',{data:oldCredentials}),failure);
  assert.deepEqual(errors,['account_auth_failed']);
});

test('SQLite guarded purchases reject cross-account and repriced requests without a debit',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'snake-purchase-guard-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const dbPath=join(dir,'shop.sqlite');
  const {send}=await boot(t,{dbPath});
  const a=await send('register',{data:creds});
  const b=await send('register',{data:{...creds,username:'Mech_Two'}});
  const alice=cookiePart(a),bob=cookiePart(b);
  const confirm={itemId:'mint',requestId:'guarded-purchase-001',expectedAccount:a.data.id,expectedPrice:60};
  assert.deepEqual((await send('buy',{cookie:bob,data:confirm})).data,{error:'purchase_account_changed'});
  assert.deepEqual((await send('buy',{cookie:alice,data:{...confirm,expectedPrice:55}})).data,{error:'price_changed'});
  const invalid=await send('buy',{cookie:alice,data:{...confirm,expectedPrice:'60'}});
  assert.equal(invalid.code,400);
  assert.deepEqual((await send('me',{cookie:alice})).data,a.data);
  assert.deepEqual((await send('me',{cookie:bob})).data,b.data);
  const requests=await Promise.all([send('buy',{cookie:alice,data:confirm}),send('buy',{cookie:alice,data:confirm})]);
  assert.deepEqual(requests.map(r=>r.code),[200,200]);
  assert.deepEqual(requests.map(r=>r.data.applied).sort(),[false,true]);
  assert.deepEqual(requests.map(r=>r.data.balance),[40,40]);
  assert.deepEqual((await send('buy',{cookie:alice,data:{...confirm,expectedPrice:55}})).data,{error:'purchase_key_conflict'});
  assert.deepEqual((await send('buy',{cookie:bob,data:confirm})).data,{error:'purchase_account_changed'});

  // Simulate a purchase finalized when this skin cost 55, before the price changed to 60.
  const owner=new DatabaseSync(dbPath);
  try{
    owner.exec('BEGIN IMMEDIATE');
    owner.prepare('INSERT INTO cosmetics(account_id,item) VALUES(?,?)').run(b.data.id,'mint');
    owner.prepare('INSERT INTO ledger(account_id,action_key,delta,item,time) VALUES(?,?,?,?,?)').run(b.data.id,'purchase:historical-price-01',-55,'mint',1);
    owner.prepare('UPDATE accounts SET balance=balance-55 WHERE id=?').run(b.data.id);
    owner.exec('COMMIT');
  }finally{owner.close();}
  const historical={...confirm,expectedAccount:b.data.id,requestId:'historical-price-01'};
  const replay=await send('buy',{cookie:bob,data:{...historical,expectedPrice:55}});
  assert.equal(replay.code,200);
  assert.equal(replay.data.applied,false);
  assert.equal(replay.data.balance,45);
  assert.deepEqual(replay.data.inventory,['mint']);
  assert.deepEqual((await send('buy',{cookie:bob,data:historical})).data,{error:'purchase_key_conflict'});
  assert.equal((await send('me',{cookie:bob})).data.balance,45);
});

test('logout-all is off by default and opt-in same-origin CSRF revokes only the account',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'snake-auth-epoch-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const dbPath=join(dir,'sessions.sqlite');
  const disabled=await boot(t,{dbPath});
  const registered=await disabled.send('register',{data:creds});
  const old=cookiePart(registered),id=registered.data.id;
  assert.equal((await disabled.send('session-csrf',{cookie:old})).code,404);
  assert.equal((await disabled.send('logout-all',{cookie:old,data:{}})).code,404);
  await disabled.close();
  const db=new DatabaseSync(dbPath);t.after(()=>db.close());
  db.exec('ALTER TABLE accounts DROP COLUMN auth_epoch');
  const origin='http://127.0.0.1';
  const errors=[];
  const {send,accounts}=await boot(t,{dbPath,publicOrigin:origin,sessionRevocationEnabled:true,onError:e=>errors.push(e.message)});
  const alternate=cookiePart(await send('login',{data:creds}));
  const another=cookiePart(await send('login',{data:creds}));
  const unrelated=cookiePart(await send('register',{data:{...creds,username:'Mech_Two'}}));
  const epoch=()=>db.prepare('SELECT auth_epoch FROM accounts WHERE id=?').get(id).auth_epoch;
  assert.equal(epoch(),0);
  assert.equal((await send('logout',{cookie:alternate,data:{}})).code,200);
  assert.equal((await send('me',{cookie:alternate})).code,401);
  assert.equal((await send('me',{cookie:another})).code,200);
  const proof=await send('session-csrf',{cookie:old});
  assert.equal(proof.code,200);assert.equal(proof.cache,'no-store');
  assert.match(proof.data.csrfToken,/^[a-f0-9]{64}$/);
  assert.notEqual(proof.data.csrfToken,old.split('=')[1]);
  const headers={origin,'x-csrf-token':proof.data.csrfToken};
  for(const [badHeaders,target,body] of [[{},old,{}],[{origin},old,{}],[{...headers,origin:'http://evil.invalid'},old,{}],[headers,another,{}],[headers,old,{accountId:999}]]){
    const r=await send('logout-all',{cookie:target,headers:badHeaders,data:body});
    assert.ok([400,403].includes(r.code));assert.equal(r.cookie,null);
  }
  assert.equal(epoch(),0);
  db.exec("CREATE TRIGGER reject_revoke BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT,'synthetic-private-log-value'); END");
  const failed=await send('logout-all',{cookie:old,headers,data:{}});
  assert.equal(failed.code,500);assert.equal(failed.cookie,null);assert.equal(epoch(),0);
  assert.deepEqual(errors,['account_auth_failed']);
  assert.equal((await send('me',{cookie:old})).code,200);
  assert.equal((await send('me',{cookie:another})).code,200);
  db.exec('DROP TRIGGER reject_revoke');

  const pendingSeat=accounts.matchSeat({headers:{cookie:another}});
  assert.equal(pendingSeat(),id);
  const result=await send('logout-all',{cookie:old,headers,data:{}});
  assert.equal(result.code,200);assert.equal(result.cache,'no-store');
  assert.match(result.cookie,/^snake_session=;.*Max-Age=0/);
  assert.equal(epoch(),1);assert.equal(pendingSeat(),null);
  assert.equal((await send('me',{cookie:old})).code,401);
  assert.equal((await send('me',{cookie:another})).code,401);
  assert.equal((await send('me',{cookie:unrelated})).code,200);
  const fresh=await send('login',{data:creds});
  assert.equal(fresh.code,200);assert.equal(fresh.data.id,id);
  assert.equal(fresh.data.auth_epoch,undefined);
});

test('SQLite denies a login whose exact credential snapshot predates an epoch bump',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'snake-fence-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const dbPath=join(dir,'sessions.sqlite');
  const db=new DatabaseSync(dbPath);t.after(()=>db.close());
  // Intercept only the first post-prepare snapshot read and simulate a separate
  // committed revocation before scrypt resolves, without timing sleeps.
  const prepare=DatabaseSync.prototype.prepare;let afterSnapshot;
  t.mock.method(DatabaseSync.prototype,'prepare',function(sql,...args){
    const stmt=prepare.call(this,sql,...args);
    if(!sql.startsWith('SELECT id,salt,verifier,password_kdf,auth_epoch'))return stmt;
    return {get(...binds){const prior=stmt.get(...binds);const act=afterSnapshot;afterSnapshot=null;act?.(prior);return prior;}};
  });
  const {send}=await boot(t,{dbPath});
  const registered=await send('register',{data:creds});
  afterSnapshot=({id})=>{
    db.exec('BEGIN IMMEDIATE');
    db.prepare('UPDATE accounts SET auth_epoch=auth_epoch+1 WHERE id=?').run(id);
    db.prepare('DELETE FROM sessions WHERE account_id=?').run(id);
    db.exec('COMMIT');
  };
  const stale=await send('login',{data:creds});
  assert.equal(stale.code,401);assert.equal(stale.cookie,null);
  assert.equal((await send('me',{cookie:cookiePart(registered)})).code,401);
  assert.equal((await send('login',{data:creds})).code,200);
});


test('QA-07: twenty independent SQLite connections repeat the same final at one barrier', {timeout:14000},async t=>{
 const dir=await mkdtemp(join(tmpdir(),'snake-sqlite-replay20-'));
 const dbPath=join(dir,'fixture.sqlite'),workers=[];
 let root;
 t.after(async()=>{for(const w of workers)await w.terminate();await root?.close();await rm(dir,{recursive:true,force:true});});
 root=await boot(t,{dbPath});
 const one=await root.send('register',{data:creds});
 const two=await root.send('register',{data:{...creds,username:'Mech_Two'}});
 assert.equal(one.code,201);assert.equal(two.code,201);
 const final={matchId:'owned-sqlite-replay20',arena:'ice',cause:'time',ranking:[
  {id:'seat1',nick:'First',rank:1,score:8},{id:'seat2',nick:'Second',rank:2,score:6}],
  awards:[{userId:one.data.id,seat:'seat1',coins:10},{userId:two.data.id,seat:'seat2',coins:10}]};
 const gate=new SharedArrayBuffer(4),control=new Int32Array(gate),results=[],exits=[];
 // Open each connection before the shared start; schema initialization is
 // not part of the exercised concurrent financial transaction.
 for(let i=0;i<20;i++){
  const w=new Worker(new URL('./test-final-replay-worker.mjs',import.meta.url),{workerData:{dbPath,gate,final}});
  workers.push(w);
  exits.push(once(w,'exit').then(([code])=>code));
  exits.at(-1).catch(()=>{});
  assert.deepEqual((await once(w,'message'))[0],{ready:true});
  results.push(once(w,'message').then(([answer])=>answer.applied));
  results.at(-1).catch(()=>{});
 }
 Atomics.store(control,0,1);Atomics.notify(control,0,20);
 const replies=await Promise.all(results);
 assert.equal(replies.filter(x=>x===true).length,1);
 assert.equal(replies.filter(x=>x===false).length,19);
 assert.deepEqual(await Promise.all(exits),Array(20).fill(0));
 const profiles=await Promise.all([one,two].map(a=>root.send('me',{cookie:cookiePart(a)})));
 assert.deepEqual(profiles.map(x=>[x.data.balance,x.data.recentMatches.length,x.data.recentMatches[0].coins]),[[110,1,10],[110,1,10]]);
 const read=new DatabaseSync(dbPath,{readOnly:true});
 try{assert.equal(read.prepare('SELECT count(*) AS n FROM match_finals').get().n,1);}finally{read.close();}
 assert.throws(()=>root.accounts.settleMatch({...final,arena:'night'}),/match_final_conflict/);
 await root.close();
});
