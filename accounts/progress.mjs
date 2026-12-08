// Прогресс игрока: уровень, ежедневная награда, задания дня, игровое имя.
// Отдельной таблицы прогресса нет: опыт и задания считаются из match_finals
// (только обычные матчи на время с аккаунтом), а выплаты пишутся в ledger
// с уникальным ключом — повторный запрос ничего не начислит.
import {nickAllowed,normalizeName} from '../online/nick-filter.mjs';

const DAY=86_400_000;
const LIMIT=1_000_000_000;
export const DAILY_COINS=15;
export const QUESTS_PER_DAY=3;

export const QUEST_POOL=Object.freeze([
  Object.freeze({id:'play3',title:'Сыграй 3 матча на время',goal:3,coins:10,stat:'matches'}),
  Object.freeze({id:'food60',title:'Съешь 60 еды за день',goal:60,coins:10,stat:'food'}),
  Object.freeze({id:'best25',title:'Набери 25 еды в одном матче',goal:25,coins:15,stat:'best'}),
  Object.freeze({id:'win1',title:'Выиграй матч у соперника',goal:1,coins:15,stat:'wins'}),
  Object.freeze({id:'ice2',title:'Сыграй 2 матча на Льду',goal:2,coins:10,stat:'ice'}),
  Object.freeze({id:'night2',title:'Сыграй 2 матча в Ночном биоме',goal:2,coins:10,stat:'night'}),
]);

export const dayKey=t=>new Date(t).toISOString().slice(0,10);
export const dayStart=t=>Math.floor(t/DAY)*DAY;

// Одинаковый набор заданий для всех игроков в течение UTC-дня.
export function questsFor(key){
  let seed=Array.from(key).reduce((h,ch)=>(Math.imul(h,31)+ch.charCodeAt(0))>>>0,7);
  const pool=[...QUEST_POOL],picked=[];
  while(picked.length<QUESTS_PER_DAY){
    seed=(Math.imul(seed,1103515245)+12345)>>>0;
    picked.push(pool.splice(seed%pool.length,1)[0]);
  }
  return picked;
}

// Уровень n начинается с 50·n·(n−1) опыта: 2 → 100, 3 → 300, 4 → 600, 5 → 1000…
export const xpForLevel=n=>50*n*(n-1);
export function levelFor(xp){let n=1;while(xpForLevel(n+1)<=xp)n++;return n;}
// Опыт за матч: 10 за участие + съеденная еда + 25 за победу (если соперник был).
export const matchXp=r=>10+r.score+(r.win?25:0);

export function ensureDisplayName(db){
  const columns=()=>new Set(db.prepare('PRAGMA table_info(accounts)').all().map(c=>c.name));
  const initial=columns();
  if(!initial.has('display_name')||!initial.has('display_key')){
    db.exec('BEGIN IMMEDIATE');
    try{
      const current=columns();
      if(!current.has('display_name'))db.exec('ALTER TABLE accounts ADD COLUMN display_name TEXT');
      if(!current.has('display_key'))db.exec('ALTER TABLE accounts ADD COLUMN display_key TEXT');
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS accounts_display_key ON accounts(display_key) WHERE display_key IS NOT NULL');
}

const NAME_SHAPE=/^[\p{L}\p{N}][\p{L}\p{N} _.\-]*$/u;
export function validDisplayName(value){
  if(typeof value!=='string')return null;
  const name=value.normalize('NFKC').trim().replace(/\s+/gu,' ');
  const length=Array.from(name).length;
  if(length<3||length>16||!NAME_SHAPE.test(name))return null;
  if(/^игрок\s*\d*$/iu.test(name)||/^player\s*\d*$/iu.test(name))return null; // как подпись по умолчанию
  if(!nickAllowed(name))return null;
  return name;
}

const PATHS=new Set(['/api/account/progress','/api/account/daily','/api/account/quests/claim','/api/account/display-name']);

export function makeProgress({db,now=Date.now,fail,txn,readJson,reply,requireUser,onRename=()=>{}}){
  const stmts=Object.fromEntries(Object.entries({
    rows:`WITH seats AS (
      SELECT m.time AS time,json_extract(aw.value,'$.seat') AS seat,json_array_length(m.payload,'$.ranking') AS players,
      json_extract(m.payload,'$.arena') AS arena,m.payload AS payload
      FROM match_finals m, json_each(m.payload,'$.awards') aw WHERE json_extract(aw.value,'$.userId')=?)
      SELECT time,players,arena,
      (SELECT json_extract(r.value,'$.score') FROM json_each(seats.payload,'$.ranking') r WHERE json_extract(r.value,'$.id')=seats.seat) AS score,
      (SELECT json_extract(r.value,'$.rank') FROM json_each(seats.payload,'$.ranking') r WHERE json_extract(r.value,'$.id')=seats.seat) AS place
      FROM seats WHERE seat IS NOT NULL`,
    account:'SELECT balance,display_name FROM accounts WHERE id=?',
    taken:'SELECT id FROM accounts WHERE display_key=? AND id<>?',
    rename:'UPDATE accounts SET display_name=?,display_key=? WHERE id=?',
    logged:'SELECT delta FROM ledger WHERE account_id=? AND action_key=?',
    log:'INSERT INTO ledger(account_id,action_key,delta,item,time) VALUES(?,?,?,NULL,?)',
    setBalance:'UPDATE accounts SET balance=? WHERE id=?',
  }).map(([name,sql])=>[name,db.prepare(sql)]));

  function matches(id){
    return stmts.rows.all(id).map(r=>{
      const score=Number(r.score??0),players=Number(r.players??0);
      return {time:Number(r.time),arena:r.arena,score,win:Number(r.place)===1&&players>=2};
    });
  }
  function dayStats(rows){
    const s={matches:0,food:0,best:0,wins:0,ice:0,night:0};
    for(const r of rows){
      s.matches++;s.food+=r.score;s.best=Math.max(s.best,r.score);
      if(r.win)s.wins++;
      if(r.arena==='ice')s.ice++;else if(r.arena==='night')s.night++;
    }
    return s;
  }

  function view(id,t=now()){
    const account=stmts.account.get(id);
    const all=matches(id),start=dayStart(t),key=dayKey(t);
    const xp=all.reduce((sum,r)=>sum+matchXp(r),0),level=levelFor(xp);
    const stats=dayStats(all.filter(r=>r.time>=start&&r.time<start+DAY));
    return {
      accountId:id,
      displayName:account.display_name??null,
      balance:Number(account.balance),
      xp,level,levelXp:xpForLevel(level),nextLevelXp:xpForLevel(level+1),
      day:key,resetsAt:start+DAY,
      daily:{coins:DAILY_COINS,claimed:Boolean(stmts.logged.get(id,'daily:'+key))},
      quests:questsFor(key).map(q=>{
        const progress=Math.min(q.goal,stats[q.stat]);
        return {id:q.id,title:q.title,goal:q.goal,coins:q.coins,progress,done:progress>=q.goal,
          claimed:Boolean(stmts.logged.get(id,`quest:${key}:${q.id}`))};
      }),
    };
  }

  function grant(id,actionKey,coins){
    return txn(()=>{
      if(stmts.logged.get(id,actionKey))return false;
      const balance=Number(stmts.account.get(id).balance)+coins;
      if(balance>LIMIT)fail(409,'balance_limit');
      stmts.log.run(id,actionKey,coins,now());
      stmts.setBalance.run(balance,id);
      return true;
    });
  }

  function rename(id,value){
    if(value===null){stmts.rename.run(null,null,id);onRename();return;}
    const name=validDisplayName(value);
    if(!name)fail(400,'invalid_display_name');
    const key=normalizeName(name);
    txn(()=>{
      if(stmts.taken.get(key,id))fail(409,'display_name_taken');
      stmts.rename.run(name,key,id);
    });
    onRename();
  }

  async function handle(req,res,path,method){
    if(method==='GET'&&path==='/api/account/progress')return reply(res,200,view(requireUser(req).id));
    if(method!=='POST')fail(405,'method_not_allowed');
    const expected=req.headers['x-snake-account-id'];
    const current=()=>{
      const {id}=requireUser(req);
      if(expected!==String(id))fail(409,'progress_account_changed');
      return id;
    };
    current();
    const data=await readJson(req);
    const id=current();
    const t=now(),key=dayKey(t);
    if(path==='/api/account/daily'){
      if(Object.keys(data).length)fail(400,'invalid_request');
      const applied=grant(id,'daily:'+key,DAILY_COINS);
      return reply(res,200,{...view(id,t),applied});
    }
    if(path==='/api/account/quests/claim'){
      if(Object.keys(data).length!==1||typeof data.questId!=='string')fail(400,'invalid_request');
      const quest=questsFor(key).find(q=>q.id===data.questId);
      if(!quest)fail(400,'invalid_quest');
      if(!view(id,t).quests.find(q=>q.id===quest.id).done)fail(409,'quest_incomplete');
      const applied=grant(id,`quest:${key}:${quest.id}`,quest.coins);
      return reply(res,200,{...view(id,t),applied});
    }
    if(path==='/api/account/display-name'){
      if(Object.keys(data).length!==1||!Object.hasOwn(data,'displayName'))fail(400,'invalid_request');
      rename(id,data.displayName);
      return reply(res,200,view(id,t));
    }
    fail(404,'route_not_found');
  }

  return {owns:path=>PATHS.has(path),handle,view,displayName:id=>stmts.account.get(id)?.display_name??null};
}
