import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createAccounts} from './accounts.mjs';
import {fairTable} from './fair-play.mjs';

const DAY=86_400_000;

function call(accounts,url){
  return new Promise((resolve,reject)=>{
    const req={url,method:'GET',headers:{},socket:{remoteAddress:'127.0.0.1'}};
    const res={status:0,writeHead(s){this.status=s;},end(body){resolve({status:this.status,body:JSON.parse(body)});}};
    accounts.handle(req,res).catch(reject);
  });
}

test('таблица лидеров: победы, лучший счёт, периоды и арены',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'snake-lb-'));
  const dbPath=join(dir,'lb.sqlite');
  const accounts=createAccounts({dbPath});
  try{
    const db=new DatabaseSync(dbPath);
    const add=db.prepare('INSERT INTO accounts(name,name_key,salt,verifier,balance,created_at,display_name,display_key) VALUES(?,?,?,?,?,?,?,?)');
    // логины alice_login/bob_login в таблице не видны — только игровые имена
    const alice=Number(add.run('alice_login','alice_login','s','v',0,0,'Alice','alice').lastInsertRowid);
    const bob=Number(add.run('bob_login','bob_login','s','v',0,0,'Bob','bob').lastInsertRowid);
    const final=db.prepare('INSERT INTO match_finals(id,payload,time) VALUES(?,?,?)');
    const now=Date.now();
    const match=(id,arena,time,rows)=>final.run(id,JSON.stringify({matchId:id,arena,cause:'time',
      ranking:rows.map(r=>({id:r.seat,nick:r.seat,score:r.score,rank:r.rank})),
      awards:rows.filter(r=>r.user).map(r=>({userId:r.user,coins:10,seat:r.seat}))}),time);
    match('m1','night',now-1000,[{seat:'a',user:alice,score:20,rank:1},{seat:'b',user:bob,score:9,rank:2}]);
    match('m2','ice',now-2000,[{seat:'a',user:alice,score:5,rank:2},{seat:'b',user:bob,score:11,rank:1}]);
    match('m3','night',now-3000,[{seat:'a',user:alice,score:14,rank:1},{seat:'g',score:2,rank:2}]);
    match('solo','night',now-4000,[{seat:'b',user:bob,score:40,rank:1}]);
    match('old','night',now-3*DAY,[{seat:'b',user:bob,score:99,rank:1},{seat:'a',user:alice,score:1,rank:2}]);
    db.close();

    const week=await call(accounts,'/api/account/leaderboard');
    assert.equal(week.status,200);
    assert.equal(week.body.period,'week');
    assert.deepEqual(week.body.rows.map(r=>r.name),['Bob','Alice']);
    const bobRow=week.body.rows.find(r=>r.name==='Bob');
    const aliceRow=week.body.rows.find(r=>r.name==='Alice');
    assert.equal(bobRow.wins,2,'старый матч недели засчитан, соло-победа — нет');
    assert.equal(bobRow.best,99);
    assert.equal(bobRow.matches,4);
    assert.equal(aliceRow.wins,2);
    assert.equal(week.body.rows[0].name,'Bob','при равных победах выше лучший счёт');

    const day=await call(accounts,'/api/account/leaderboard?period=day');
    const bobDay=day.body.rows.find(r=>r.name==='Bob');
    assert.equal(bobDay.wins,1);
    assert.equal(bobDay.best,40);
    assert.equal(day.body.rows[0].name,'Alice');

    const ice=await call(accounts,'/api/account/leaderboard?period=all&arena=ice');
    assert.deepEqual(ice.body.rows.map(r=>r.name),['Bob','Alice']);

    const bad=await call(accounts,'/api/account/leaderboard?period=year');
    assert.equal(bad.status,400);
    const badArena=await call(accounts,'/api/account/leaderboard?arena=lava');
    assert.equal(badArena.status,400);
  }finally{
    accounts.close();
    rmSync(dir,{recursive:true,force:true});
  }
});

test('guest leaderboard returns only public fields and refreshes the 15-second cache',async()=>{
  let now=2*DAY;
  const accounts=createAccounts({dbPath:':memory:',now:()=>now});
  try{
    const url='/api/account/leaderboard?period=day&arena=night';
    const initial=await call(accounts,url);
    assert.deepEqual(initial.body,{period:'day',arena:'night',generatedAt:now,rows:[]});
    now+=14_999;
    assert.deepEqual((await call(accounts,url)).body,initial.body);
    now++;
    assert.equal((await call(accounts,url)).body.generatedAt,now);
    for(const suffix of ['?arena=','?period=day&period=all','?arena=night&arena=ice','?extra=1']){
      const bad=await call(accounts,'/api/account/leaderboard'+suffix);
      assert.equal(bad.status,400);
      assert.deepEqual(bad.body,{error:'invalid_leaderboard'});
    }
  }finally{accounts.close();}
});

test('an eligible shared first counts for both players in the public table',()=>{
 const ranking=[{id:'a',score:9,rank:1},{id:'b',score:9,rank:1},{id:'c',score:6,rank:3}];
 const awards=ranking.map((p,i)=>({userId:i+1,seat:p.id,coins:10}));
 const table=fairTable([{time:DAY,arena:'night',ranking,awards}]);
 assert.deepEqual([...table.values()].map(row=>row.wins),[1,1,0]);
 assert.deepEqual(ranking.map(row=>row.rank),[1,1,3]);
});
