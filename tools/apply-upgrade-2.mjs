#!/usr/bin/env node
// Набор 2: фильтр ников, игровое имя, уровни, награда дня, задания, новые скины.
// Требует применённого набора 1 (tools/apply-upgrade.mjs).
// Запуск из корня репозитория:  node tools/apply-upgrade-2.mjs
// Сначала проверяет все якоря, потом пишет: либо всё, либо ничего. Повторный запуск безопасен.
import {readFileSync,writeFileSync,existsSync} from 'node:fs';

const requires=[
  ['online/game.mjs','export function addQuickBot('],
  ['accounts/accounts.mjs','function leaderboard('],
  ['server.mjs','"/leaderboard.js"'],
];

const edits=[
  {file:'online/server.mjs',done:"from './nick-filter.mjs'",insert:'before',
    anchor:"import {renderLobbyHelp} from './lobby-help.mjs';",
    text:"import {cleanNick,nickAllowed} from './nick-filter.mjs';\n"},
  {file:'online/server.mjs',done:'cleanNick(nickOf(',insert:'replace',
    anchor:"const nick=nickOf(data.nick)||'Змейка';",
    text:"const nick=cleanNick(nickOf(data.nick))||'Змейка';"},
  {file:'online/server.mjs',done:'!nickAllowed(roomName)',insert:'replace',
    anchor:'roomName=parseRoomName(data.roomName);',
    text:"roomName=parseRoomName(data.roomName);\nif(roomName&&!nickAllowed(roomName))return error(400,'invalid_room_name');"},
  {file:'accounts/accounts.mjs',done:"from './progress.mjs'",insert:'before',
    anchor:"import {claimMatchAuthority} from './match-authority.mjs';",
    text:"import {ensureDisplayName,makeProgress} from './progress.mjs';\n"},
  {file:'accounts/accounts.mjs',done:'ensureDisplayName(db);',insert:'before',
    anchor:'const lifecycle=authority?makeMatchLifecycle(db):null;',
    text:'ensureDisplayName(db);\n'},
  {file:'accounts/accounts.mjs',done:'makeProgress({db',insert:'before',
    anchor:'const clans=clansEnabled===true?makeSqliteClans(db,',
    text:'const progress=makeProgress({db,now,fail,txn,readJson,reply,requireUser});\n'},
  {file:'accounts/accounts.mjs',done:'progress?.owns(path)',insert:'before',
    anchor:"else if (method==='GET' && path==='/api/account/catalog') reply(res,200,{items:CATALOG});",
    text:'else if (progress.owns(path)) await progress.handle(req,res,path,method);\n'},
  {file:'accounts/accounts.mjs',done:'COALESCE(a.display_name',insert:'replace',
    anchor:'SELECT a.name AS name,COUNT(*) AS matches,',
    text:"SELECT COALESCE(a.display_name,'Игрок '||a.id) AS name,COUNT(*) AS matches,"},
  {file:'server.mjs',done:'"/progress.js"',insert:'replace',
    anchor:'["/leaderboard.js",[readFileSync(new URL("./unified/leaderboard.js",import.meta.url)),js]]',
    text:'["/leaderboard.js",[readFileSync(new URL("./unified/leaderboard.js",import.meta.url)),js]],\n'+
      '["/progress",[readFileSync(new URL("./unified/progress.html",import.meta.url)),html]],\n'+
      '["/progress.js",[readFileSync(new URL("./unified/progress.js",import.meta.url)),js]]'},
  {file:'online/public/skins.js',done:'cobalt:',insert:'replace',
    anchor:"rose:Object.freeze({name:'Пион',color:'#ff8ac4',price:85})",
    text:"rose:Object.freeze({name:'Пион',color:'#ff8ac4',price:85}),\n"+
      "lime:Object.freeze({name:'Лайм',color:'#c6ff4d',price:80}),\n"+
      "copper:Object.freeze({name:'Медь',color:'#e08a4f',price:110}),\n"+
      "cobalt:Object.freeze({name:'Кобальт',color:'#4f7dff',price:120}),\n"+
      "ruby:Object.freeze({name:'Рубин',color:'#ff4d6d',price:130}),\n"+
      "amethyst:Object.freeze({name:'Аметист',color:'#9b5cff',price:140}),\n"+
      "snow:Object.freeze({name:'Снег',color:'#eef6ff',price:160})"},
];

const cache=new Map();
const read=file=>{
  if(!cache.has(file)){
    if(!existsSync(file))throw new Error(`Нет файла ${file}. Запусти скрипт из корня репозитория.`);
    cache.set(file,readFileSync(file,'utf8'));
  }
  return cache.get(file);
};

const problems=[],skipped=[],plan=[];
for(const [file,marker] of requires){
  try{if(!read(file).includes(marker))problems.push(`${file}: нет правок набора 1 — сначала node tools/apply-upgrade.mjs`);}
  catch(error){problems.push(error.message);}
}
for(const e of edits){
  let src;
  try{src=read(e.file);}catch(error){problems.push(error.message);continue;}
  if(src.includes(e.done)){skipped.push(`${e.file}: уже применено`);continue;}
  const count=src.split(e.anchor).length-1;
  if(count!==1){problems.push(`${e.file}: якорь найден ${count} раз(а), ожидался 1 → ${e.anchor.slice(0,70)}…`);continue;}
  plan.push(e);
}
if(problems.length){
  console.error('Ничего не изменено. Проблемы:');
  for(const p of problems)console.error(' - '+p);
  process.exit(1);
}
for(const e of plan){
  const src=cache.get(e.file);
  cache.set(e.file,e.insert==='replace'?src.replace(e.anchor,()=>e.text):src.replace(e.anchor,()=>e.text+e.anchor));
}
const touched=new Set(plan.map(e=>e.file));
for(const file of touched)writeFileSync(file,cache.get(file));
console.log(`Готово: применено правок ${plan.length}, файлов изменено ${touched.size}.`);
for(const s of skipped)console.log(' · '+s);
console.log('Дальше: npm test');
