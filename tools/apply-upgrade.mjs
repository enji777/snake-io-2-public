#!/usr/bin/env node
// Применяет правки «боты в быстром матче» + «таблица лидеров» к snake-io-2-public.
// Запуск из корня репозитория:  node tools/apply-upgrade.mjs
// Сначала проверяет ВСЕ якоря, и только потом пишет файлы: либо всё, либо ничего.
// Повторный запуск безопасен: уже применённые правки пропускаются.
import {readFileSync,writeFileSync,existsSync} from 'node:fs';

const MARK='snake-upgrade-2026-12';

const edits=[
  {
    file:'online/game.mjs',
    done:'export function addQuickBot(',
    anchor:'export function resetFood(room){',
    insert:'before',
    text:`// ${MARK}: a single labelled bot for a lone quick-match seeker.
// Bots never hold an account seat, so they cannot receive coins or history.
const quickBotNames=['Иней','Вихрь','Искра','Комета','Тень'];
export function addQuickBot(room){
if(!room?.quick||!(room.bots instanceof Map)||room.bots.size)return null;
const bounds=worldFor(room);
const id='bot-1';
const nick=quickBotNames[Math.floor(Math.random()*quickBotNames.length)];
const bot={id,nick,bot:true,alive:false,color:'#deaaff',seq:0,score:0,x:bounds.width/2,y:bounds.height/2,heading:0,turn:0,spin:0,boost:false,shield:0,bodySerial:0,body:[]};
room.bots.set(id,bot);room.quickBot=true;
return bot;
}
`
  },
  {
    file:'online/round.mjs',
    done:'room.training||room.quickBot',
    anchor:'if(room.training)roster.push(...room.bots.keys());',
    insert:'replace',
    text:'if(room.training||room.quickBot)roster.push(...room.bots.keys());'
  },
  {
    file:'online/server.mjs',
    done:'addQuickBot} from \'./game.mjs\'',
    anchor:"import {makeRoom, addPlayer, applyInput, respawn, snapshot, step, expirePlayer} from './game.mjs';",
    insert:'replace',
    text:"import {makeRoom, addPlayer, applyInput, respawn, snapshot, step, expirePlayer, addQuickBot} from './game.mjs';"
  },
  {
    file:'online/server.mjs',
    done:'quickBotFillMs=0,',
    anchor:'emptyMs=120000,quickLeaseMs=15000,',
    insert:'replace',
    text:'emptyMs=120000,quickLeaseMs=15000,quickBotFillMs=0,'
  },
  {
    file:'online/server.mjs',
    done:'room.quickSoloSince',
    anchor:"if(!draining&&room.quick&&before==='waiting'&&room.players.size===2&&",
    insert:'before',
    text:`// ${MARK}: a lone connected quick seeker gets one labelled bot after
// quickBotFillMs (0 = off). Quick stays a guest mode: no match id, no award.
if(quickBotFillMs>0&&room.quick&&before==='waiting'){
const solo=room.players.size===1?room.players.values().next().value:null;
if(!draining&&solo&&!room.bots.size&&streamLinkLive(solo,beatAt)){
room.quickSoloSince??=now;
if(now-room.quickSoloSince>=quickBotFillMs){
room.quickSoloSince=null;
if(addQuickBot(room)&&startRound(room,solo)!=='ok'){room.bots.clear();room.quickBot=false;}
}
}else room.quickSoloSince=null;
}
`
  },
  {
    file:'server.mjs',
    done:'quickBotFillMs:',
    anchor:'quickLeaseMs:config.quickLeaseMs,',
    insert:'replace',
    text:'quickLeaseMs:config.quickLeaseMs,quickBotFillMs:config.quickBotFillMs??15000,'
  },
  {
    file:'server.mjs',
    done:'"/leaderboard.js"',
    anchor:'["/shell.css",[readFileSync(new URL("./unified/shell.css",import.meta.url)),"text/css; charset=utf-8"]]',
    insert:'replace',
    text:'["/shell.css",[readFileSync(new URL("./unified/shell.css",import.meta.url)),"text/css; charset=utf-8"]],\n'+
      '["/leaderboard",[readFileSync(new URL("./unified/leaderboard.html",import.meta.url)),html]],\n'+
      '["/leaderboard.js",[readFileSync(new URL("./unified/leaderboard.js",import.meta.url)),js]]'
  },
  {
    file:'accounts/accounts.mjs',
    done:'function leaderboard(',
    anchor:'const txn = fn => {',
    insert:'before',
    text:`// ${MARK}: public leaderboard from settled ordinary timed matches only.
// Guests, quick, training and free arena never create match_finals awards.
// A solo round can be won by its only player, so wins need 2+ participants.
const leaderboardStmt=db.prepare(\`
WITH seats AS (
SELECT json_extract(aw.value,'$.userId') AS account_id,json_extract(aw.value,'$.seat') AS seat,
json_array_length(m.payload,'$.ranking') AS players,m.payload AS payload
FROM match_finals m, json_each(m.payload,'$.awards') aw
WHERE m.time>=? AND (? IS NULL OR json_extract(m.payload,'$.arena')=?)
), placed AS (
SELECT s.account_id,s.players,
(SELECT json_extract(r.value,'$.score') FROM json_each(s.payload,'$.ranking') r WHERE json_extract(r.value,'$.id')=s.seat) AS score,
(SELECT json_extract(r.value,'$.rank') FROM json_each(s.payload,'$.ranking') r WHERE json_extract(r.value,'$.id')=s.seat) AS place
FROM seats s WHERE s.seat IS NOT NULL
)
SELECT a.name AS name,COUNT(*) AS matches,
SUM(CASE WHEN placed.place=1 AND placed.players>=2 THEN 1 ELSE 0 END) AS wins,
MAX(COALESCE(placed.score,0)) AS best,SUM(COALESCE(placed.score,0)) AS food
FROM placed JOIN accounts a ON a.id=placed.account_id
GROUP BY a.id ORDER BY wins DESC,best DESC,food DESC,a.name_key LIMIT 20\`);
const leaderboardPeriods={day:DAY,week:7*DAY,all:null};
const leaderboardCache=new Map();
function leaderboard(rawUrl){
const params=new URL(rawUrl||'/','http://local.invalid').searchParams;
const period=params.get('period')??'week',arena=params.get('arena')||null;
if(!Object.hasOwn(leaderboardPeriods,period)||(arena!==null&&arena!=='night'&&arena!=='ice'))fail(400,'invalid_leaderboard');
const key=period+':'+(arena??''),t=now(),hit=leaderboardCache.get(key);
if(hit&&t-hit.at<15_000)return hit.value;
const span=leaderboardPeriods[period];
const rows=leaderboardStmt.all(span===null?0:t-span,arena,arena).map((r,i)=>({place:i+1,name:r.name,
matches:Number(r.matches),wins:Number(r.wins),best:Number(r.best),food:Number(r.food)}));
const value={period,arena,generatedAt:t,rows};
leaderboardCache.set(key,{at:t,value});
return value;
}
`
  },
  {
    file:'accounts/accounts.mjs',
    done:"path==='/api/account/leaderboard'",
    anchor:"else if (method==='GET' && path==='/api/account/catalog') reply(res,200,{items:CATALOG});",
    insert:'before',
    text:"else if (method==='GET' && path==='/api/account/leaderboard') reply(res,200,leaderboard(req.url));\n"
  },
  {
    file:'START-HERE.md',
    optional:true,
    done:'добавится бот',
    anchor:'Противник не подменяется ботом.',
    insert:'replace',
    text:'Если за 15 секунд второй человек не нашёлся, добавится бот с пометкой — такие матчи без наград.'
  }
];

const cache=new Map();
const read=file=>{
  if(!cache.has(file)){
    if(!existsSync(file))throw new Error(`Нет файла ${file}. Запусти скрипт из корня репозитория.`);
    cache.set(file,readFileSync(file,'utf8'));
  }
  return cache.get(file);
};

const plan=[],skipped=[],problems=[];
for(const e of edits){
  let src;
  try{src=read(e.file);}catch(err){(e.optional?skipped:problems).push(err.message);continue;}
  if(src.includes(e.done)){skipped.push(`${e.file}: уже применено`);continue;}
  const count=src.split(e.anchor).length-1;
  if(count!==1){
    const msg=`${e.file}: якорь найден ${count} раз(а), ожидался 1 → ${e.anchor.slice(0,70)}…`;
    (e.optional?skipped:problems).push(msg);continue;
  }
  plan.push(e);
}

if(problems.length){
  console.error('Ничего не изменено. Проблемы:');
  for(const p of problems)console.error(' - '+p);
  console.error('Скорее всего файл уже менялся после 08.12.2026. Пришли его — подгоню якоря.');
  process.exit(1);
}

for(const e of plan){
  const src=cache.get(e.file);
  const next=e.insert==='replace'?src.replace(e.anchor,()=>e.text):src.replace(e.anchor,()=>e.text+e.anchor);
  cache.set(e.file,next);
}
const touched=new Set(plan.map(e=>e.file));
for(const file of touched)writeFileSync(file,cache.get(file));

console.log(`Готово: применено правок ${plan.length}, файлов изменено ${touched.size}.`);
for(const s of skipped)console.log(' · '+s);
console.log('Дальше: npm test');
