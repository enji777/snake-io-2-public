import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createAccounts} from './accounts.mjs';
import {adminTokenDigest} from './admin.mjs';

const TOKEN='test-admin-token-0123456789';

const actors=new Map();
function call(accounts,{method='GET',url,body,cookie,token}){
  const chunks=body===undefined?[]:[Buffer.from(JSON.stringify(body))];
  const req={method,url,
    headers:{host:'127.0.0.1:3000',origin:'http://127.0.0.1:3000',
      ...(body!==undefined?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{}),
      ...(token?{authorization:'Bearer '+token}:{}),
      ...(actors.has(cookie)?{'x-snake-account-id':String(actors.get(cookie))}:{})},
    socket:{remoteAddress:'127.0.0.1'},
    async *[Symbol.asyncIterator](){yield* chunks;}};
  return new Promise((resolve,reject)=>{
    const res={status:0,headers:{},writeHead(s,h={}){this.status=s;this.headers=h;},
      end(text){resolve({status:this.status,headers:this.headers,body:JSON.parse(text)});}};
    accounts.handle(req,res).catch(reject);
  });
}
async function register(accounts,username){
  const r=await call(accounts,{method:'POST',url:'/api/account/register',body:{username,password:'test-password-1'}});
  assert.equal(r.status,201,JSON.stringify(r.body));
  const cookie=String(r.headers['Set-Cookie']).split(';',1)[0];
  actors.set(cookie,r.body.id);
  return {id:r.body.id,cookie};
}
const temp=()=>{const dir=mkdtempSync(join(tmpdir(),'snake-admin-'));return {dir,dbPath:join(dir,'a.sqlite')};};

test('админка выключена без токена',async()=>{
  const {dir,dbPath}=temp();const accounts=createAccounts({dbPath});
  try{
    const r=await call(accounts,{url:'/api/account/admin/stats',token:TOKEN});
    assert.equal(r.status,404);
  }finally{accounts.close();rmSync(dir,{recursive:true,force:true});}
});

test('админка: токен, статистика, поиск, сброс имени, бан, копия',async()=>{
  const {dir,dbPath}=temp();
  const backupDir=join(dir,'backups');
  const accounts=createAccounts({dbPath,adminTokenHash:adminTokenDigest(TOKEN),backupDir});
  try{
    const troll=await register(accounts,'troll_1');
    const fine=await register(accounts,'fine_1');
    let r=await call(accounts,{method:'POST',url:'/api/account/display-name',body:{displayName:'Плохое Имя'},cookie:troll.cookie});
    assert.equal(r.status,200);

    assert.equal((await call(accounts,{url:'/api/account/admin/stats'})).status,401);
    assert.equal((await call(accounts,{url:'/api/account/admin/stats',token:'wrong-token-wrong-token'})).status,401);

    r=await call(accounts,{url:'/api/account/admin/stats',token:TOKEN});
    assert.equal(r.status,200);
    assert.equal(r.body.accounts.total,2);
    assert.equal(r.body.series.length,14);
    assert.equal(r.body.coinsToday.starter?.count,2);

    r=await call(accounts,{url:'/api/account/admin/accounts?q=troll',token:TOKEN});
    assert.deepEqual(r.body.accounts.map(a=>a.login),['troll_1']);
    r=await call(accounts,{url:'/api/account/admin/accounts?q='+encodeURIComponent('плохое'),token:TOKEN});
    assert.deepEqual(r.body.accounts.map(a=>a.id),[troll.id]);

    // таблица лидеров до бана видит обоих
    const db=new DatabaseSync(dbPath);
    db.prepare('INSERT INTO match_finals(id,payload,time) VALUES(?,?,?)').run('am1',JSON.stringify({matchId:'am1',arena:'night',cause:'time',
      ranking:[{id:'t',nick:'t',score:12,rank:1},{id:'f',nick:'f',score:6,rank:2}],
      awards:[{userId:troll.id,coins:10,seat:'t'},{userId:fine.id,coins:10,seat:'f'}]}),Date.now());
    db.close();

    const warmBoard=await call(accounts,{url:'/api/account/leaderboard?period=all'});
    assert.equal(warmBoard.body.rows.length,2);
    r=await call(accounts,{method:'POST',url:'/api/account/admin/rename',body:{accountId:troll.id},token:TOKEN});
    assert.equal(r.status,200);
    r=await call(accounts,{url:'/api/account/progress',cookie:troll.cookie});
    assert.equal(r.body.displayName,null);

    r=await call(accounts,{method:'POST',url:'/api/account/admin/ban',body:{accountId:troll.id,banned:true},token:TOKEN});
    assert.equal(r.status,200);
    r=await call(accounts,{url:'/api/account/progress',cookie:troll.cookie});
    assert.equal(r.status,401,'сессии заблокированного не работают');
    const bannedLogin=await call(accounts,{method:'POST',url:'/api/account/login',body:{username:'troll_1',password:'test-password-1'}});
    assert.equal(bannedLogin.status,401);assert.equal(bannedLogin.headers['Set-Cookie'],undefined);
    assert.equal(accounts.awardMatch({userId:troll.id,matchId:'banned-no-pay',coins:10}).balance,100);
    r=await call(accounts,{url:'/api/account/leaderboard?period=all'});
    assert.deepEqual(r.body.rows.map(x=>x.name),['Игрок '+fine.id],'заблокированного нет в таблице');

    r=await call(accounts,{method:'POST',url:'/api/account/admin/ban',body:{accountId:9999,banned:true},token:TOKEN});
    assert.equal(r.status,404);

    r=await call(accounts,{method:'POST',url:'/api/account/admin/backup',body:{},token:TOKEN});
    assert.equal(r.status,200);
    assert.deepEqual(readdirSync(backupDir),[r.body.file]);
    const copy=new DatabaseSync(join(backupDir,r.body.file),{readOnly:true});
    assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM accounts').get().n,2);
    copy.close();
    const restored=createAccounts({dbPath:join(backupDir,r.body.file)});
    try{
      assert.equal((await call(restored,{url:'/api/account/progress',cookie:fine.cookie})).status,200);
      assert.equal((await call(restored,{url:'/api/account/progress',cookie:troll.cookie})).status,401);
    }finally{restored.close();}

    r=await call(accounts,{url:'/api/account/admin/stats',token:TOKEN});
    assert.deepEqual(r.body.log.map(x=>x.action),['backup','ban','rename']);
    assert.equal(r.body.accounts.banned,1);

    r=await call(accounts,{method:'POST',url:'/api/account/admin/ban',body:{accountId:troll.id,banned:false},token:TOKEN});
    assert.equal(r.status,200);
  }finally{accounts.close();rmSync(dir,{recursive:true,force:true});}
});

test('админка: после 10 неверных токенов — пауза',async()=>{
  const {dir,dbPath}=temp();const accounts=createAccounts({dbPath,adminTokenHash:adminTokenDigest(TOKEN)});
  try{
    for(let i=0;i<10;i++)assert.equal((await call(accounts,{url:'/api/account/admin/stats',token:'bad-token-'+i+'-xxxxxxxx'})).status,401);
    assert.equal((await call(accounts,{url:'/api/account/admin/stats',token:'bad-token-extra-xxxxxxxx'})).status,429);
    assert.equal((await call(accounts,{url:'/api/account/admin/stats',token:TOKEN})).status,200);
  }finally{accounts.close();rmSync(dir,{recursive:true,force:true});}
});

test('лимит монет за матчи в сутки: по умолчанию выключен',async()=>{
  const {dir,dbPath}=temp();const accounts=createAccounts({dbPath});
  try{
    const u=await register(accounts,'free_1');
    const start=(await call(accounts,{url:'/api/account/progress',cookie:u.cookie})).body.balance;
    let last;
    for(let i=0;i<20;i++)last=accounts.awardMatch({userId:u.id,matchId:'free-match-'+i,coins:10});
    assert.equal(last.balance,start+200);
  }finally{accounts.close();rmSync(dir,{recursive:true,force:true});}
});

test('лимит монет за матчи в сутки: 150, повтор того же матча безопасен',async()=>{
  const {dir,dbPath}=temp();const accounts=createAccounts({dbPath,dailyMatchCoinCap:150});
  try{
    const u=await register(accounts,'capped_1');
    const start=(await call(accounts,{url:'/api/account/progress',cookie:u.cookie})).body.balance;
    let last;
    for(let i=0;i<20;i++)last=accounts.awardMatch({userId:u.id,matchId:'cap-match-'+i,coins:10});
    assert.equal(last.balance,start+150);
    const again=accounts.awardMatch({userId:u.id,matchId:'cap-match-19',coins:10});
    assert.equal(again.applied,false,'повтор матча, по которому выдано 0, не ломается');
    assert.equal(again.balance,start+150);
    assert.throws(()=>accounts.awardMatch({userId:u.id,matchId:'cap-match-0',coins:5}),/award_conflict/);
    assert.throws(()=>accounts.awardMatch({userId:u.id,matchId:'cap-match-19',coins:11}),/award_conflict/);
    const daily=await call(accounts,{method:'POST',url:'/api/account/daily',body:{},cookie:u.cookie});
    assert.equal(daily.body.balance,start+150+15,'награда дня не входит в лимит матчей');
  }finally{accounts.close();rmSync(dir,{recursive:true,force:true});}
  assert.throws(()=>createAccounts({dailyMatchCoinCap:-1}),/invalid_daily_match_coin_cap/);
});

test('частичная выплата хранит исходную сумму и новый UTC-день имеет отдельный лимит',async()=>{
  const {dir,dbPath}=temp();
  let time=Date.parse('2026-12-09T23:59:59Z');
  const accounts=createAccounts({dbPath,dailyMatchCoinCap:15,now:()=>time});
  try{
    const u=await register(accounts,'partial_cap');
    assert.equal(accounts.awardMatch({userId:u.id,matchId:'cap-first',coins:10}).balance,110);
    assert.equal(accounts.awardMatch({userId:u.id,matchId:'cap-partial',coins:10}).balance,115);
    assert.throws(()=>accounts.awardMatch({userId:u.id,matchId:'cap-partial',coins:5}),/award_conflict/);
    time+=1000;
    assert.equal(accounts.awardMatch({userId:u.id,matchId:'cap-partial',coins:10}).applied,false);
    assert.equal(accounts.awardMatch({userId:u.id,matchId:'cap-new-day',coins:10}).balance,125);
  }finally{accounts.close();rmSync(dir,{recursive:true,force:true});}
});
