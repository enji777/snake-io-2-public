import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createAccounts} from './accounts.mjs';
import {questsFor,levelFor,xpForLevel,dayKey,QUEST_POOL} from './progress.mjs';

const actors=new Map();
function call(accounts,{method='GET',url,body,cookie,expected=actors.get(cookie)}){
  const chunks=body===undefined?[]:[Buffer.from(JSON.stringify(body))];
  const req={method,url,
    headers:{host:'127.0.0.1:3000',origin:'http://127.0.0.1:3000',
      ...(body!==undefined?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{}),
      ...(expected===undefined?{}:{'x-snake-account-id':String(expected)})},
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

test('уровни: границы',()=>{
  assert.equal(levelFor(0),1);
  assert.equal(levelFor(99),1);
  assert.equal(levelFor(100),2);
  assert.equal(levelFor(325),3);
  assert.equal(xpForLevel(4),600);
});

test('задания дня: 3 разных, одинаковые весь день',()=>{
  const a=questsFor('2026-12-09'),b=questsFor('2026-12-09');
  assert.equal(a.length,3);
  assert.deepEqual(a.map(q=>q.id),b.map(q=>q.id));
  assert.equal(new Set(a.map(q=>q.id)).size,3);
  for(const q of a)assert.ok(QUEST_POOL.includes(q));
});

test('прогресс: награда за день, задания, опыт, игровое имя',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'snake-progress-'));
  const dbPath=join(dir,'p.sqlite');
  const timestamp=Date.parse('2026-12-09T12:00:00Z');
  const accounts=createAccounts({dbPath,now:()=>timestamp});
  try{
    const alice=await register(accounts,'alice_p');
    const bob=await register(accounts,'bob_p');

    const anon=await call(accounts,{url:'/api/account/progress'});
    assert.equal(anon.status,401);

    let p=await call(accounts,{url:'/api/account/progress',cookie:alice.cookie});
    assert.equal(p.status,200);
    assert.equal(p.body.level,1);
    assert.equal(p.body.daily.claimed,false);
    const start=p.body.balance;

    const wrongActor=await call(accounts,{method:'POST',url:'/api/account/daily',body:{},cookie:alice.cookie,expected:bob.id});
    assert.equal(wrongActor.status,409);assert.equal(wrongActor.body.error,'progress_account_changed');
    let d=await call(accounts,{method:'POST',url:'/api/account/daily',body:{},cookie:alice.cookie});
    assert.equal(d.status,200);assert.equal(d.body.applied,true);assert.equal(d.body.balance,start+15);
    d=await call(accounts,{method:'POST',url:'/api/account/daily',body:{},cookie:alice.cookie});
    assert.equal(d.body.applied,false);assert.equal(d.body.balance,start+15,'второй раз не начисляется');

    const quest=p.body.quests[0].id;
    const early=await call(accounts,{method:'POST',url:'/api/account/quests/claim',body:{questId:quest},cookie:alice.cookie});
    assert.equal(early.status,409);assert.equal(early.body.error,'quest_incomplete');

    // Пять сегодняшних обычных матчей: Алиса побеждает Боба, по 30 еды.
    const db=new DatabaseSync(dbPath);
    const put=db.prepare('INSERT INTO match_finals(id,payload,time) VALUES(?,?,?)');
    const now=timestamp;
    ['night','night','night','ice','ice'].forEach((arena,i)=>put.run('pm'+i,JSON.stringify({matchId:'pm'+i,arena,cause:'time',
      ranking:[{id:'a',nick:'a',score:30,rank:1},{id:'b',nick:'b',score:4,rank:2}],
      awards:[{userId:alice.id,coins:10,seat:'a'},{userId:bob.id,coins:10,seat:'b'}]}),now-1000*(i+1)));
    db.close();

    p=await call(accounts,{url:'/api/account/progress',cookie:alice.cookie});
    assert.equal(p.body.xp,5*(10+30)+3*25);
    assert.equal(p.body.level,2);
    assert.ok(p.body.quests.every(q=>q.done),JSON.stringify(p.body.quests));

    let balance=p.body.balance;
    for(const q of p.body.quests){
      const r=await call(accounts,{method:'POST',url:'/api/account/quests/claim',body:{questId:q.id},cookie:alice.cookie});
      assert.equal(r.status,200);assert.equal(r.body.applied,true);
      assert.equal(r.body.balance,balance+q.coins);balance=r.body.balance;
      const again=await call(accounts,{method:'POST',url:'/api/account/quests/claim',body:{questId:q.id},cookie:alice.cookie});
      assert.equal(again.body.applied,false);assert.equal(again.body.balance,balance);
    }
    const notToday=QUEST_POOL.find(q=>!questsFor(dayKey(timestamp)).includes(q));
    const wrong=await call(accounts,{method:'POST',url:'/api/account/quests/claim',body:{questId:notToday.id},cookie:alice.cookie});
    assert.equal(wrong.status,400);

    // Игровое имя
    let n=await call(accounts,{method:'POST',url:'/api/account/display-name',body:{displayName:'  Змеелов  '},cookie:alice.cookie});
    assert.equal(n.status,200);assert.equal(n.body.displayName,'Змеелов');
    n=await call(accounts,{method:'POST',url:'/api/account/display-name',body:{displayName:'змеелов'},cookie:bob.cookie});
    assert.equal(n.status,409);assert.equal(n.body.error,'display_name_taken');
    for(const bad of ['Сука','x','Игрок 5','<b>hi</b>','a'.repeat(17)]){
      n=await call(accounts,{method:'POST',url:'/api/account/display-name',body:{displayName:bad},cookie:bob.cookie});
      assert.equal(n.status,400,bad);
    }
    n=await call(accounts,{method:'POST',url:'/api/account/display-name',body:{displayName:'Bob the Snake'},cookie:bob.cookie});
    assert.equal(n.status,200);

    const board=await call(accounts,{url:'/api/account/leaderboard?period=day'});
    assert.deepEqual(board.body.rows.map(r=>r.name),['Змеелов','Bob the Snake']);
    assert.ok(!board.body.rows.some(r=>r.name==='alice_p'||r.name==='bob_p'),'логины не видны');

    n=await call(accounts,{method:'POST',url:'/api/account/display-name',body:{displayName:null},cookie:bob.cookie});
    assert.equal(n.body.displayName,null);
    const anonymous=await call(accounts,{url:'/api/account/leaderboard?period=day'});
    assert.ok(anonymous.body.rows.some(r=>r.name==='Игрок '+bob.id));
  }finally{
    accounts.close();
    rmSync(dir,{recursive:true,force:true});
  }
});

test('задания на счёт используют итог, а не пик до рывка',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'snake-final-score-'));
  const dbPath=join(dir,'p.sqlite');
  const timestamp=Date.parse('2026-12-10T12:00:00Z');
  const accounts=createAccounts({dbPath,now:()=>timestamp});
  let db;
  try{
    const player=await register(accounts,'finish_score');
    db=new DatabaseSync(dbPath);
    const put=db.prepare('INSERT INTO match_finals(id,payload,time) VALUES(?,?,?)');
    function record(i,score){
      // A 25-point peak followed by 3 points of boost cost is stored as 22.
      put.run('score'+i,JSON.stringify({matchId:'score'+i,arena:'night',cause:'time',
        ranking:[{id:'a',nick:'a',score,rank:1},{id:'b',nick:'b',score:4,rank:2}],
        awards:[{userId:player.id,coins:10,seat:'a'}]}),timestamp-10000+i);
    }
    const quests=async()=>Object.fromEntries((await call(accounts,
      {url:'/api/account/progress',cookie:player.cookie})).body.quests.map(q=>[q.id,q]));
    record(1,22);
    const before=await quests();
    assert.deepEqual([before.best25.title,before.best25.progress,before.best25.done],
      ['Набери 25 очков к концу матча',22,false]);
    assert.deepEqual([before.food60.title,before.food60.progress,before.food60.done],
      ['Набери 60 итоговых очков за день',22,false]);
    record(2,25);
    record(3,13);
    const after=await quests();
    assert.deepEqual([after.best25.progress,after.best25.done,after.food60.progress,after.food60.done],
      [25,true,60,true]);
  }finally{
    db?.close();
    accounts.close();
    rmSync(dir,{recursive:true,force:true});
  }
});
