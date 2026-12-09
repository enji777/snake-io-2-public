#!/usr/bin/env node
// Набор 3: честный подсчёт (анти-накрутка), дневной лимит монет за матчи (по желанию),
// блокировка аккаунтов, админка со статистикой и резервными копиями.
// Требует наборов 1 и 2. Запуск из корня репозитория:  node tools/apply-upgrade-3.mjs
// Сначала проверяет все якоря, потом пишет: либо всё, либо ничего. Повторный запуск безопасен.
import {readFileSync,writeFileSync,existsSync} from 'node:fs';

const requires=[
  ['accounts/accounts.mjs','function leaderboard('],
  ['accounts/accounts.mjs','progress?.owns(path)'],
  ['server.mjs','"/progress.js"'],
];

const LB_START='// snake-upgrade-2026-12: public leaderboard from settled ordinary timed matches only.';
const LB_END='const txn = fn => {';
const LB_BLOCK=`// snake-upgrade-3: leaderboard with fair-play counting (accounts/fair-play.mjs).
// Guests, quick, training and free arena never create match_finals awards. Banned accounts are hidden.
const leaderboardFinals=db.prepare('SELECT time,payload FROM match_finals WHERE time>=? ORDER BY time,id');
const leaderboardAccount=db.prepare("SELECT COALESCE(display_name,'Игрок '||id) AS name FROM accounts WHERE id=? AND banned_at IS NULL");
const leaderboardPeriods={day:DAY,week:7*DAY,all:null};
const leaderboardCache=new Map();
function leaderboard(rawUrl){
const params=new URL(rawUrl||'/','http://local.invalid').searchParams;
const period=params.get('period')??'week',arena=params.get('arena')||null;
if(!Object.hasOwn(leaderboardPeriods,period)||(arena!==null&&arena!=='night'&&arena!=='ice'))fail(400,'invalid_leaderboard');
const key=period+':'+(arena??''),t=now(),hit=leaderboardCache.get(key);
if(hit&&t-hit.at<15_000)return hit.value;
const span=leaderboardPeriods[period];
const finals=leaderboardFinals.all(span===null?0:t-span).map(r=>({...JSON.parse(r.payload),time:Number(r.time)}))
.filter(f=>arena===null||f.arena===arena);
const table=[...fairTable(finals)].map(([id,s])=>({id,...s,name:leaderboardAccount.get(id)?.name})).filter(r=>r.name);
table.sort((a,b)=>b.wins-a.wins||b.best-a.best||b.food-a.food||a.id-b.id);
const rows=table.slice(0,20).map((r,i)=>({place:i+1,name:r.name,matches:r.matches,wins:r.wins,best:r.best,food:r.food}));
const value={period,arena,generatedAt:t,rows};
leaderboardCache.set(key,{at:t,value});
return value;
}
// snake-upgrade-3: optional daily cap on match coins (null = off, the original demo formula).
// The match final and its awards stay unchanged; only the ledger delta is capped (it may be 0).
if(dailyMatchCoinCap!==null&&(!Number.isSafeInteger(dailyMatchCoinCap)||dailyMatchCoinCap<0))
throw RangeError('invalid_daily_match_coin_cap');
const matchEarnedSince=db.prepare("SELECT COALESCE(SUM(delta),0) AS earned FROM ledger WHERE account_id=? AND action_key>='match:' AND action_key<'match;' AND time>=?");
function matchCoinsAllowed(userId,coins){
if(dailyMatchCoinCap===null)return coins;
const earned=Number(matchEarnedSince.get(userId,Math.floor(now()/DAY)*DAY).earned);
return Math.max(0,Math.min(coins,dailyMatchCoinCap-earned));
}
`;

const edits=[
  {file:'accounts/accounts.mjs',done:"from './fair-play.mjs'",insert:'before',
    anchor:"import {ensureDisplayName,makeProgress} from './progress.mjs';",
    text:"import {fairTable} from './fair-play.mjs';\nimport {makeAdmin} from './admin.mjs';\n"},
  {file:'accounts/accounts.mjs',done:'dailyMatchCoinCap=null',insert:'replace',
    anchor:'tournamentSessionCookie=false,now=Date.now,onError=()=>{}}',
    text:'tournamentSessionCookie=false,dailyMatchCoinCap=null,adminTokenHash=null,backupDir=null,now=Date.now,onError=()=>{}}'},
  {file:'accounts/accounts.mjs',done:'snake-upgrade-3: leaderboard',region:[LB_START,LB_END],text:LB_BLOCK},
  {file:'accounts/accounts.mjs',done:'previous.requested_delta??previous.delta',insert:'replace',
    anchor:"if(previous.delta!==coins) throw new RangeError('award_conflict');",
    text:"if(previous.delta!==coins&&!(dailyMatchCoinCap!==null&&previous.delta>=0&&previous.delta<coins)) throw new RangeError('award_conflict');"},
  {file:'accounts/accounts.mjs',done:'granted=matchCoinsAllowed(userId,coins,at)',insert:'replace',
    anchor:'const balance=user.balance+coins;',
    text:'const granted=matchCoinsAllowed(userId,coins);\nconst balance=user.balance+granted;'},
  {file:'accounts/accounts.mjs',done:'saveAward.run(userId,key,granted,at,coins);',insert:'replace',
    anchor:'stmts.log.run(userId,key,coins,null,now());',
    text:'stmts.log.run(userId,key,granted,null,now());'},
  {file:'accounts/accounts.mjs',done:'s.expires_at>?${notBanned}`,\n    getIdentity:',insert:'replace',
    anchor:"getSession:'SELECT a.id,a.name FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token_digest=? AND s.expires_at>?',",
    text:"getSession:'SELECT a.id,a.name FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token_digest=? AND s.expires_at>? AND a.banned_at IS NULL',"},
  {file:'accounts/accounts.mjs',done:'s.expires_at>?${notBanned}`,\n    putSession:',insert:'replace',
    anchor:'WHERE s.token_digest=? AND s.expires_at>?`,',
    text:'WHERE s.token_digest=? AND s.expires_at>? AND a.banned_at IS NULL`,'},
  {file:'accounts/accounts.mjs',done:'const admin=adminTokenHash||backupDir?makeAdmin(',insert:'replace',
    anchor:'const progress=makeProgress({db,now,fail,txn,readJson,reply,requireUser});',
    text:'const progress=makeProgress({db,now,fail,txn,readJson,reply,requireUser});\n'+
      'const admin=makeAdmin({db,now,fail,txn,readJson,reply,tokenHash:adminTokenHash,backupDir,onError});'},
  {file:'accounts/accounts.mjs',done:'admin?.owns(path)',insert:'replace',
    anchor:'else if (progress.owns(path)) await progress.handle(req,res,path,method);',
    text:'else if (progress.owns(path)) await progress.handle(req,res,path,method);\n'+
      'else if (admin.owns(path)) await admin.handle(req,res,path,method);'},
  {file:'accounts/accounts.mjs',done:'const pending=admin?.close();',insert:'replace',
    anchor:'close:()=>{try{db.close();}finally{authority?.close();}}};',
    text:'close:()=>{admin.close();try{db.close();}finally{authority?.close();}}};'},
  {file:'server.mjs',done:'"/admin.js"',insert:'replace',
    anchor:'["/progress.js",[readFileSync(new URL("./unified/progress.js",import.meta.url)),js]]',
    text:'["/progress.js",[readFileSync(new URL("./unified/progress.js",import.meta.url)),js]],\n'+
      '["/admin",[readFileSync(new URL("./unified/admin.html",import.meta.url)),html]],\n'+
      '["/admin.js",[readFileSync(new URL("./unified/admin.js",import.meta.url)),js]]'},
];

const cache=new Map();
const read=file=>{
  if(!cache.has(file)){
    if(!existsSync(file))throw new Error(`Нет файла ${file}. Запусти скрипт из корня репозитория.`);
    cache.set(file,readFileSync(file,'utf8'));
  }
  return cache.get(file);
};
const occurrences=(src,s)=>src.split(s).length-1;

const problems=[],skipped=[],plan=[];
for(const [file,marker] of requires){
  try{if(!read(file).includes(marker))problems.push(`${file}: нет правок наборов 1–2 — сначала apply-upgrade.mjs и apply-upgrade-2.mjs`);}
  catch(error){problems.push(error.message);}
}
for(const e of edits){
  let src;
  try{src=read(e.file);}catch(error){problems.push(error.message);continue;}
  if(src.includes(e.done)){skipped.push(`${e.file}: уже применено`);continue;}
  if(e.region){
    const [start,end]=e.region;
    if(occurrences(src,start)!==1){problems.push(`${e.file}: не найден блок таблицы лидеров из набора 1`);continue;}
    const from=src.indexOf(start),to=src.indexOf(end,from);
    if(to<0||!src.slice(from,to).includes('function leaderboard(')){problems.push(`${e.file}: блок таблицы лидеров изменён вручную`);continue;}
  }else if(occurrences(src,e.anchor)!==1){
    problems.push(`${e.file}: якорь найден ${occurrences(src,e.anchor)} раз(а), ожидался 1 → ${e.anchor.slice(0,70)}…`);continue;
  }
  plan.push(e);
}
if(problems.length){
  console.error('Ничего не изменено. Проблемы:');
  for(const p of problems)console.error(' - '+p);
  process.exit(1);
}
for(const e of plan){
  const src=cache.get(e.file);
  let next;
  if(e.region){const from=src.indexOf(e.region[0]),to=src.indexOf(e.region[1],from);next=src.slice(0,from)+e.text+src.slice(to);}
  else next=e.insert==='replace'?src.replace(e.anchor,()=>e.text):src.replace(e.anchor,()=>e.text+e.anchor);
  cache.set(e.file,next);
}
const touched=new Set(plan.map(e=>e.file));
for(const file of touched)writeFileSync(file,cache.get(file));
console.log(`Готово: применено правок ${plan.length}, файлов изменено ${touched.size}.`);
for(const s of skipped)console.log(' · '+s);
console.log('Дальше: npm test');
