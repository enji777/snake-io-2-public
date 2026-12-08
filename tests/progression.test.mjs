import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join as pathJoin} from 'node:path';
import {DatabaseSync,backup} from 'node:sqlite';
import {makeUnifiedServer} from '../server.mjs';
import {createAccounts} from '../accounts/accounts.mjs';

async function boot(t,dbPath){
 const s=makeUnifiedServer({dbPath,roundOptions:{seconds:.32,countdown:.12}});
 s.listen(0,'127.0.0.1');await once(s,'listening');t.after(()=>s.stop());
 const base='http://127.0.0.1:'+s.address().port;
 const call=(route,{cookie,token,data,method=data===undefined?'GET':'POST'}={})=>
  fetch(base+route,{method,signal:AbortSignal.timeout(10000),
   headers:{...(cookie?{cookie}:{}),...(token?{authorization:'Bearer '+token}:{}),...(data?{'content-type':'application/json'}:{})},
   body:data&&JSON.stringify(data)});
 const register=async username=>{
  const r=await call('/api/account/register',{data:{username,password:'synthetic-passphrase-147'}});
  assert.equal(r.status,201);
  return {cookie:r.headers.get('set-cookie').split(';',1)[0],...(await r.json())};
 };
 const balance=async cookie=>{
  const r=await call('/api/account/me',{cookie});assert.equal(r.status,200);return (await r.json()).balance;
 };
 const enter=async (data,cookie)=>{
  const r=await call('/room',{data,cookie});assert.equal(r.status,201);return r.json();
 };
 const start=async p=>assert.equal((await call('/room/'+p.room+'/start-round',{method:'POST',token:p.token})).status,200);
 const watch=async p=>{
  const r=await call('/room/'+p.room+'/stream',{token:p.token});
  assert.equal(r.status,200);
  const reader=r.body.getReader(), d=new TextDecoder();let buf='';
  return {stop:()=>reader.cancel(),phase:async want=>{
   for(;;){
    let i=buf.indexOf('\n\n');
    if(i===-1){
     let data=await reader.read();assert.ok(!data.done);buf+=d.decode(data.value,{stream:true});continue;
    }
    const e=buf.slice(0,i);buf=buf.slice(i+2);
    if(e.startsWith('event: heartbeat')){
     const proof=JSON.parse(e.split('\ndata: ')[1]);
     const ack=await call('/room/'+p.room+'/heartbeat',{token:p.token,data:proof});
     assert.equal(ack.status,200);await ack.arrayBuffer();continue;
    }
    if(!e.startsWith('event: snapshot'))continue;
    const f=JSON.parse(e.split('\ndata: ')[1]);
    if(f.round?.phase===want)return f;
   }
  }};
 };
 return {s,call,register,balance,enter,start,watch};
}
async function dbFor(t){
 const dir=await mkdtemp(pathJoin(tmpdir(),'snake-test-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 return pathJoin(dir,'match.sqlite');
}
let pause=ms=>new Promise(r=>setTimeout(r,ms));
async function waitForBalance(api,cookie,target){
 for(let left=80;left>0;left--){
  const balance=await api.balance(cookie);if(balance===target)return;
  await pause(40);
 }
 assert.equal(await api.balance(cookie),target);
}

test('off-screen final pays each distinct account once across both tabs, reconnect and restart',async t=>{
 const dbPath=await dbFor(t),api=await boot(t,dbPath);
 const a=await api.register('Pilot_One'),b=await api.register('Pilot_Two'),c=await api.register('Not_In_Match');
 const p1=await api.enter({mode:'timed',nick:'Первый'},a.cookie);
 const p2=await api.enter({code:p1.room,nick:'Вторая вкладка'},a.cookie);
 const p3=await api.enter({code:p1.room,nick:'Друг'},b.cookie);
 const p4=await api.enter({code:p1.room,nick:'Гость',userId:c.id,accountId:c.id,coins:500,matchId:'fake-id-123'});
 const sessions=await Promise.all([p1,p2,p3,p4].map(api.watch));
 await Promise.all(sessions.map(s=>s.phase('waiting')));
 await api.start(p1);
 await Promise.all(sessions.map(s=>s.stop()));
 await waitForBalance(api,a.cookie,110);
 assert.equal(await api.balance(b.cookie),110);
 assert.equal(await api.balance(c.cookie),100);
 const again=await api.watch(p1),frame=await again.phase('finished');
 assert.equal(frame.round.ranking.length,4);
 for(const key of ['rewardSeat','userId','matchId','awards','balance','token_digest','snake_session'])
  assert.ok(!JSON.stringify(frame).includes('"'+key+'"'),key);
 assert.equal(await api.balance(a.cookie),110);
 await api.start(p1);
 // After reconnect this is a genuinely distinct match, not a resettlement.
 await again.phase('countdown');await again.phase('finished');
 assert.equal(await api.balance(a.cookie),120);
 assert.equal(await api.balance(b.cookie),110);
 await again.stop();await api.s.stop();
 const restarted=await boot(t,dbPath);
 assert.equal(await restarted.balance(a.cookie),120);
 assert.equal(await restarted.balance(b.cookie),110);
 const db=new DatabaseSync(dbPath,{readOnly:true});
 try {
  assert.equal(db.prepare('SELECT count(*) n FROM match_finals').get().n,2);
  assert.equal(db.prepare("SELECT count(*) n FROM ledger WHERE action_key LIKE 'match:%'").get().n,3);
  assert.equal(db.prepare('SELECT count(DISTINCT id) n FROM match_finals').get().n,2);
 }finally{db.close();}
});

test('training and sandbox do not pay; a session revoked before starting cannot earn',async t=>{
 const api=await boot(t),a=await api.register('Rules_Pilot');
 const train=await api.enter({mode:'training'},a.cookie),s=await api.watch(train);
 await api.start(train);await s.phase('finished');await s.stop();
 assert.equal(await api.balance(a.cookie),100);
 const sandbox=await api.enter({mode:'sandbox'},a.cookie);
 assert.equal(sandbox.mode,'sandbox');
 assert.equal((await api.call('/room/'+sandbox.room+'/start-round',{method:'POST',token:sandbox.token})).status,409);
 const seat=await api.enter({mode:'timed'},a.cookie),match=await api.watch(seat);
 assert.equal((await api.call('/api/account/logout',{cookie:a.cookie,data:{}})).status,200);
 await api.start(seat);await match.phase('finished');await match.stop();
 const auth=await api.call('/api/account/login',{data:{username:a.name,password:'synthetic-passphrase-147'}});
 assert.equal(auth.status,200);assert.equal((await auth.json()).balance,100);
});

test('final and ledger commit atomically; duplicate is a no-op, conflicting payload is rejected',async t=>{
 const dbPath=await dbFor(t),api=await boot(t,dbPath),a=await api.register('Atomic_Pilot');
 const accounts=createAccounts({dbPath});t.after(()=>accounts.close());
 const match={matchId:'atomic-final-234',arena:'night',cause:'time',
  ranking:[{id:'p1',nick:'Игрок',score:4,rank:1}],awards:[{userId:a.id,coins:10}]};
 assert.throws(()=>accounts.settleMatch({...match,awards:[...match.awards,{userId:a.id+100,coins:10}]}),/unknown_account/);
 assert.equal(await api.balance(a.cookie),100);
 assert.deepEqual(accounts.settleMatch(match),{applied:true});
 assert.deepEqual(accounts.settleMatch(match),{applied:false});
 assert.throws(()=>accounts.settleMatch({...match,cause:'eliminated'}),/match_final_conflict/);
 assert.equal(await api.balance(a.cookie),110);
});

test('a real server crash after a durable receipt cannot lose or double the award',async t=>{
 const dbPath=await dbFor(t);
 const {spawn}=await import('node:child_process');
 const api=await boot(t,dbPath),a=await api.register('Crash_Recovery');
 await api.s.stop();
 function lockedDb(sql){
  const db=new DatabaseSync(dbPath);
  try{db.exec(sql);}finally{db.close();}
 }
 lockedDb(`CREATE TRIGGER test_fail_award BEFORE INSERT ON ledger
   WHEN NEW.action_key LIKE 'match:%' BEGIN SELECT RAISE(ABORT,'test_interrupted_wallet'); END;`);
 const program=`
  import {makeUnifiedServer} from './server.mjs';
  const s=makeUnifiedServer({dbPath:process.argv[1],roundOptions:{seconds:.32,countdown:.12}});
  s.listen(0,'127.0.0.1',()=>console.log(s.address().port));
 `;
 const child=spawn(process.execPath,['--input-type=module','-e',program,dbPath],{
  cwd:new URL('..',import.meta.url),stdio:['ignore','pipe','pipe']
 });
 const exited=once(child,'exit');t.after(async()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');await exited;});
 const port=Number(String((await once(child.stdout,'data'))[0]).trim());
 assert.ok(Number.isInteger(port)&&port>0);
 const base='http://127.0.0.1:'+port;
 const request=(route,options={})=>fetch(base+route,{signal:AbortSignal.timeout(10000),...options});
 const entered=await request('/room',{method:'POST',headers:{cookie:a.cookie,'content-type':'application/json'},body:JSON.stringify({mode:'timed',nick:'Проверка сбоя'})});
 assert.equal(entered.status,201);
 const player=await entered.json(),path='/room/'+player.room+'/',headers={authorization:'Bearer '+player.token};
 const stream=await request(path+'stream',{headers});assert.equal(stream.status,200);
 const reader=stream.body.getReader(),decoder=new TextDecoder();
 assert.equal((await request(path+'start-round',{method:'POST',headers})).status,200);
 let pending='';
 for(;;){
  const {done,value}=await reader.read();assert.ok(!done);pending+=decoder.decode(value,{stream:true});
  if(pending.includes('"phase":"finished"'))break;
 }
 // A visible final means outbox receipt committed, despite the award trigger.
 const before=new DatabaseSync(dbPath,{readOnly:true});
 let matchId;
 try{
  const row=before.prepare('SELECT id,attempts FROM match_outbox').get();
  assert.ok(row.attempts>=1);matchId=row.id;
  assert.equal(before.prepare('SELECT count(*) n FROM match_finals').get().n,0);
  assert.equal(before.prepare('SELECT balance FROM accounts WHERE id=?').get(a.id).balance,100);
 }finally{before.close();}
 child.kill('SIGKILL');
 const [,signal]=await exited;assert.equal(signal,'SIGKILL');
 await reader.cancel().catch(()=>{});
 lockedDb('DROP TRIGGER test_fail_award');
 const revived=await boot(t,dbPath);
 await waitForBalance(revived,a.cookie,110);
 await revived.s.stop();
 const revivedAgain=await boot(t,dbPath);
 assert.equal(await revivedAgain.balance(a.cookie),110);
 const check=new DatabaseSync(dbPath,{readOnly:true});
 try {
  assert.equal(check.prepare('SELECT count(*) n FROM match_outbox').get().n,0);
  assert.equal(check.prepare('SELECT count(*) n FROM match_finals WHERE id=?').get(matchId).n,1);
  assert.equal(check.prepare('SELECT count(*) n FROM ledger WHERE account_id=? AND action_key=?').get(a.id,'match:'+matchId).n,1);
 }finally{check.close();}
});

test('outbox refuses a different result with the same id and deduplicates after delivery',async t=>{
 const dbPath=await dbFor(t),api=await boot(t,dbPath),a=await api.register('Queued_Once');
 let time=1000;const accounts=createAccounts({dbPath,now:()=>time});t.after(()=>accounts.close());
 const match={matchId:'queued-result-234',arena:'ice',cause:'time',ranking:[{id:'p1',nick:'Игрок',score:4,rank:1}],awards:[{userId:a.id,coins:10}]};
 assert.deepEqual(accounts.enqueueMatch(match),{queued:true});
 assert.deepEqual(accounts.enqueueMatch(match),{queued:false});
 assert.throws(()=>accounts.enqueueMatch({...match,cause:'eliminated'}),/match_final_conflict/);
 assert.equal(accounts.drainMatchOutbox(),1);
 assert.equal(accounts.drainMatchOutbox(),0);
 assert.deepEqual(accounts.enqueueMatch(match),{queued:false});
 assert.equal(await api.balance(a.cookie),110);
});

test('a failed disk receipt never publishes a final; it retries after storage recovers',async t=>{
 const dbPath=await dbFor(t),api=await boot(t,dbPath),a=await api.register('Receipt_Recovery');
 const db=new DatabaseSync(dbPath);t.after(()=>db.close());
 db.exec(`CREATE TRIGGER test_fail_receipt BEFORE INSERT ON match_outbox
   BEGIN SELECT RAISE(ABORT,'test_receipt_unavailable'); END;`);
 const player=await api.enter({mode:'timed'},a.cookie),live=await api.watch(player);
 try{
  await api.start(player);
  const pending=await live.phase('settling');
  assert.deepEqual(pending.round.ranking,[]);
  assert.equal(await api.balance(a.cookie),100);
  assert.equal(db.prepare('SELECT count(*) n FROM match_outbox').get().n,0);
  db.exec('DROP TRIGGER test_fail_receipt');
  const stored=await live.phase('finished');
  assert.equal(stored.round.ranking.length,1);
  assert.equal(await api.balance(a.cookie),110);
 }finally{await live.stop();}
});

test('a consistent backup taken with SQLite open restores a queued reward',async t=>{
 const dbPath=await dbFor(t),api=await boot(t,dbPath),a=await api.register('Backup_Recovery');
 await api.s.stop();
 const accounts=createAccounts({dbPath});t.after(()=>accounts.close());
 const match={matchId:'backup-result-234',arena:'night',cause:'time',ranking:[{id:'p1',nick:'Игрок',score:4,rank:1}],awards:[{userId:a.id,coins:10}]};
 accounts.enqueueMatch(match);
 const target=await dbFor(t);
 const source=new DatabaseSync(dbPath,{readOnly:true});
 try{await backup(source,target);}finally{source.close();}
 const restored=await boot(t,target);
 assert.equal(await restored.balance(a.cookie),110);
 const check=new DatabaseSync(target,{readOnly:true});
 try{
  assert.equal(check.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.equal(check.prepare('SELECT count(*) n FROM match_finals WHERE id=?').get(match.matchId).n,1);
  assert.equal(check.prepare('SELECT count(*) n FROM match_outbox').get().n,0);
 }finally{check.close();}
});

test('match history is account-scoped, bounded to 20, and supports pre-history records',async t=>{
 const dbPath=await dbFor(t),api=await boot(t,dbPath);
 const a=await api.register('History_Player'),b=await api.register('Other_Player');
 const room=await api.enter({mode:'timed',arena:'ice',nick:'Не выдавать чужой ник'},a.cookie);
 const guest=await api.enter({code:room.room,nick:'Чужой игрок'},b.cookie);
 const [x,y]=await Promise.all([api.watch(room),api.watch(guest)]);
 try{
  await api.start(room);
  const f=await x.phase('finished');
  const personal=f.round.ranking.find(p=>p.id===room.id);
  const r=await api.call('/api/account/me',{cookie:a.cookie});
  const [entry]= (await r.json()).recentMatches;
  assert.deepEqual(entry,{time:entry.time,arena:'ice',cause:f.round.cause,
    players:2,coins:10,rank:personal.rank,score:personal.score});
 }finally{await x.stop();await y.stop();}
 let time=100;
 const store=createAccounts({dbPath,now:()=>++time});t.after(()=>store.close());
 const match={matchId:'history-previous',arena:'night',cause:'time',
  ranking:[{id:'p1',nick:'private nickname',score:4,rank:1}],awards:[{userId:a.id,coins:10}]};
 store.settleMatch(match);
 const earlier=(await (await api.call('/api/account/me',{cookie:a.cookie})).json()).recentMatches;
 assert.equal(earlier[1].rank,null);assert.equal(earlier[1].score,null);
 for(let i=0;i<22;i++)store.settleMatch({...match,matchId:'history-new-'+i,awards:[{userId:a.id,coins:10,seat:'p1'}]});
 const aHistory=(await (await api.call('/api/account/me',{cookie:a.cookie})).json()).recentMatches;
 assert.equal(aHistory.length,20);
 assert.ok(aHistory.every((row,i)=>i===0||row.time<=aHistory[i-1].time));
 assert.ok(!JSON.stringify(aHistory).includes('private nickname'));
 const bHistory=(await (await api.call('/api/account/me',{cookie:b.cookie})).json()).recentMatches;
 assert.equal(bHistory.length,1);
 assert.equal((await api.call('/api/account/me')).status,401);
});

test('owned equipped skin is stable for both clients; guests and forged/unowned skins use defaults',async t=>{
 const dbPath=await dbFor(t),api=await boot(t,dbPath),a=await api.register('Skin_Player');
 const bought=await api.call('/api/account/buy',{cookie:a.cookie,data:{itemId:'mint',requestId:'own-skin-1601'}});
 assert.equal(bought.status,200);
 const equip=await api.call('/api/account/equip',{cookie:a.cookie,data:{itemId:'mint'}});
 assert.equal(equip.status,200);
 const p=await api.enter({mode:'timed',nick:'Мятный',skin:'nebula',color:'#abcdef'},a.cookie);
 const guest=await api.enter({code:p.room,nick:'Гость',skin:'mint',equipped:'mint'});
 const [first,second]=await Promise.all([api.watch(p),api.watch(guest)]);
 try{
  await api.start(p);
  const aFrame=await first.phase('active'),bFrame=await second.phase('active');
  for(const frame of [aFrame,bFrame]){
   const own=frame.players.find(x=>x.id===p.id),other=frame.players.find(x=>x.id===guest.id);
   assert.equal(own.skin,'mint');assert.equal(own.color,'#55f3a5');
   assert.equal(other.skin,undefined);
   assert.notEqual(other.color,'#55f3a5');
  }
  assert.equal((await api.call('/api/account/equip',{cookie:a.cookie,data:{itemId:null}})).status,200);
  assert.equal((await first.phase('finished')).players.find(x=>x.id===p.id).skin,'mint');
 }finally{await first.stop();await second.stop();}
 const db=new DatabaseSync(dbPath);
 try{db.prepare('UPDATE accounts SET equipped=? WHERE id=?').run('nebula',a.id);}finally{db.close();}
 const p2=await api.enter({mode:'timed',skin:'nebula'},a.cookie),fresh=await api.watch(p2);
 try{
  const w=await fresh.phase('waiting');
  assert.equal(w.players.find(x=>x.id===p2.id).skin,undefined);
 }finally{await fresh.stop();}
});
