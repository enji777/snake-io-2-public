import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

const source=await readFile(new URL('../public/client.js',import.meta.url),'utf8');
const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
const fragment=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end));

function node(){
 const classes=new Set();
 return {hidden:true,disabled:false,textContent:'',children:[],dataset:{},attributes:new Map(),
  setAttribute(name,value){this.attributes.set(name,value);},
  classList:{contains:c=>classes.has(c),toggle(c,on){if(on)classes.add(c);else classes.delete(c);}},
  replaceChildren(...children){this.children=children;},append(...children){this.children.push(...children);}};
}
const own={id:'me',nick:'Я',alive:true,score:7,rank:1};
const finish={phase:'finished',number:1,host:'me',leftMs:0,cause:'time',ranking:[own]};
function fixture(seat={},arena,oldHtml=false){
 const nodes=new Map(),restorations=[];
 const $=id=>{
  if(oldHtml&&['result-context','result-reward-note','result-replay','round-announcement','settling-help','waiting-roster','waiting-roster-title','waiting-roster-list'].includes(id))return null;
  if(!nodes.has(id))nodes.set(id,node());
  return nodes.get(id);
 };
 const scope={$,motion:{},practiceBestNote:null,navigator:{onLine:true},syncLeaveConfirmation(){},syncRoomRefreshOffer(){},document:{activeElement:null,createElement:node},session:{id:'me',mode:'timed',...seat},
  snapshot:{arena,players:[own]},online:true,paintedRound:'',roundUiKey:'',pose:null,roundAnnouncement:$('round-announcement'),announcedFinal:null,announcedDeadline:null,getComputedStyle:()=>({getPropertyValue:()=> '1'}),
  boosting:false,angle:0,state(){},sendControl(){},clearGameInput(){},focusArena(){},
  revealCompactArenaTop(){restorations.push(scope.paintedRound);}};
 const api=runInNewContext(
  fragment('function setRoomActionCue(', 'function resetRoomActions(')+
  fragment('function gameplayKills(', 'let lastGameplayAnnouncement=')+
  fragment('let spectatorFinalFocus=', 'function state(')+
  fragment('function retainShownFinal(', 'function sendControl(')+
  fragment('const roundRu=', 'function paintHud(')+'\n({overlay,paintRound,retainShownFinal,setClockPending(x){awaitingNetworkSnapshot=x;}})',scope);
 return {scope,restorations,context:$('result-context'),reward:$('result-reward-note'),$:id=>$(id),...api};
}

test('true finals display the mode, canonical arena and factual finish reason alongside results',()=>{
 for(const [seat,arena,round,expected] of [
  [{arena:'night'},'ice',finish,'На время · Лёд · Время вышло'],
  [{quick:true},'night',{...finish,cause:'eliminated'},'Быстрый матч · 1 на 1 · Ночной биом · Все змейки выбыли'],
  [{training:true,arena:'ice'},undefined,{...finish,cause:'eliminated'},'Тренировка · Лёд · Все змейки выбыли'],
  [{},'night',{...finish,training:true},'Тренировка · Ночной биом · Время вышло'],
 ]){
  const x=fixture(seat,arena);
  x.paintRound(round,own);
  assert.equal(x.context.hidden,false);
  assert.equal(x.context.textContent,expected);
  assert.equal(x.$('round-results').children.length,1);
  assert.equal(x.$('round-start').textContent,seat.quick?'Найти новый матч':'Ещё раунд');
 }
});

test('visual treatment follows the accepted rank and does not persist in the next round',()=>{
 const x=fixture();
 const rival={id:'rival',nick:'Сосед',rank:2,score:3};
 for(const [ranking,want] of [[[own],'solo'],[[own,rival],'win'],
  [[own,{...rival,rank:1,score:own.score}],'tie'],[[{...rival,rank:1},{...own,rank:2}],'place'],
  [[rival],undefined]]){
  x.paintRound({...finish,ranking},own);
  assert.equal(x.$('overlay').dataset.resultTone,want);
 }
 x.scope.snapshot.round={...finish,ranking:[own,rival]};
 x.paintRound(x.scope.snapshot.round,own);
 assert.equal(x.retainShownFinal('Переподключаюсь…'),true);
 assert.equal(x.$('overlay').dataset.resultTone,'win');
 x.paintRound({...finish,number:2,phase:'countdown',leftMs:3000},own);
 assert.equal(x.$('overlay').dataset.resultTone,undefined);
});

test('unknown or incompatible context is omitted, never echoed or replaced by a guessed arena or reason',()=>{
 const x=fixture({arena:'night',mode:'other'},'unknown');
 x.paintRound({...finish,cause:'<trap>'},own);
 assert.equal(x.context.hidden,true);
 assert.equal(x.context.textContent,'');
 assert.equal(x.$('round-results').children.length,1);
 const y=fixture({quick:true,training:true},'ice');
 y.paintRound({...finish,cause:null},own);
 assert.equal(y.context.textContent,'Лёд');
});

test('ordinary and Quick finals report the score gap from frozen ranks, including a tie for first',()=>{
 const peer={id:'peer',nick:'Друг',score:4,rank:2};
 for(const [seat,ranking,expected] of [
  [{training:false},[own,peer],'Отрыв: 3 ед.'],
  [{training:false,guestEntry:true},[{...peer,score:10,rank:1},{...own,rank:2}],'До равенства с лидером: 3 ед.'],
  [{quick:true,training:false},[own,{...peer,score:7,rank:1}],'У лидеров по 7 ед.'],
  [{training:false},[{...peer,score:12,rank:1},{id:'other',nick:'Ещё игрок',score:12,rank:1},{...own,rank:3}],'До равенства с лидером: 5 ед.'],
 ]){
  const x=fixture(seat,'night');
  // The opponent can leave after the final and live scores aren't final ranks.
  x.scope.snapshot.players=[{...own,score:99}];
  x.paintRound({...finish,training:false,ranking},own);
  assert.equal(x.context.textContent.split(' · ').at(-1),expected);
  assert.ok(x.$('round-announcement').textContent.includes(expected));
 }
});

test('score context does not compare a solo player, bots, training, queued seats or an inconsistent final',()=>{
 const peer={id:'peer',nick:'Друг',score:4,rank:2};
 for(const [seat,round] of [
  [{training:false},finish],
  [{training:false},{...finish,ranking:[own,{...peer,bot:true}]}],
  [{training:true},{...finish,ranking:[own,peer]}],
  [{training:false},{...finish,training:true,ranking:[own,peer]}],
  [{mode:'sandbox'},{...finish,ranking:[own,peer]}],
  [{training:false},{...finish,cause:'unknown',ranking:[own,peer]}],
  [{training:false},{...finish,ranking:[own,{...peer,rank:1}]}],
  [{training:false},{...finish,lobby:{queued:['me']},ranking:[own,peer]}],
 ]){
  const x=fixture(seat,'night');
  x.paintRound(round,own);
  assert.doesNotMatch(x.context.textContent,/Отрыв|До равенства с лидером|У лидеров по/);
 }
});

test('context changes even when title and ranks are identical and resets outside a genuine final',()=>{
 for(const phase of ['waiting','countdown','active','settling']){
  const x=fixture({},'night');
  x.paintRound(finish,own);
  x.paintRound({...finish,cause:'eliminated'},own);
  assert.match(x.context.textContent,/Все змейки выбыли$/);
  x.paintRound({...finish,phase},own);
  assert.equal(x.context.hidden,true,phase);
  assert.equal(x.context.textContent,'');
 }
 const x=fixture({},'ice');
 x.paintRound(finish,own);
 x.overlay('Связь прервалась. Переподключаюсь…');
 assert.equal(x.context.hidden,true);
 assert.equal(x.context.textContent,'');
 x.paintRound({...finish,ranking:[]},own);
 assert.equal(x.context.hidden,true);
 assert.equal(x.context.textContent,'');
});

test('old markup without optional details still paints a final and keeps contextual text readable in the result overlay',()=>{
 const x=fixture({quick:true,training:false},'night',true);
 assert.doesNotThrow(()=>x.paintRound(finish,own));
 assert.equal(x.$('round-results').children.length,1);
 assert.equal(x.$('round-start').textContent,'Найти новый матч');
 assert.match(html,/<p id="result-context" hidden><\/p>/);
 assert.match(html,/id="overlay-text"[^>]*><\/b>(?:<p id="settling-help" hidden>[^<]*<\/p>)?<p id="result-context" hidden><\/p>/);
});

const noRewards='В этом режиме наград нет';
const conditionalProfile='Если за матч предусмотрена награда, её статус появится в профиле';

test('canonical Quick and training finals explain no rewards, while timed finals only point to profile',()=>{
 for(const [seat,roundTraining,expected] of [
  [{quick:true,training:false},false,noRewards],
  [{training:true},true,noRewards],
  [{training:false},false,conditionalProfile],
  // Omitted legacy copies are fine when the other server flag is known.
  [{quick:true},false,noRewards],
  [{training:true},undefined,noRewards],
  [{training:false},undefined,conditionalProfile],
  // Account state and balances do not prove inclusion, settlement, or a payout.
  [{training:false,account:{id:'verified',balance:200},signedIn:true},false,conditionalProfile],
  [{training:false,account:null,signedIn:false},false,conditionalProfile],
 ]){
  const x=fixture(seat,'night');
  x.paintRound({...finish,training:roundTraining},own);
  assert.equal(x.reward.hidden,false);
  assert.equal(x.reward.textContent,expected);
  assert.equal(x.$('round-results').children.length,1);
 }
 assert.match(html,/<\/ol><p id="result-reward-note" hidden><\/p><button[^>]+id="open-final-reward-profile"[^>]+hidden/);
 assert.match(html,/<\/button><p id="training-lesson-recap" hidden><\/p><p id="training-best-note" hidden><\/p><p id="wide-challenge-recap" hidden><\/p><p class="room-action-cue" id="round-start-roster-note" hidden><\/p><p class="room-action-cue" id="round-start-cue" hidden><\/p><p class="room-action-cue" id="result-replay" hidden><\/p><button type="button" id="round-start" aria-describedby="round-start-roster-note round-start-cue result-replay"/);
 assert.match(html,/id="open-guest-next-profile"[^>]*aria-describedby="result-reward-note"[^>]* hidden/);
});

test('missing, malformed or conflicting mode flags and unsupported endings never imply rewards',()=>{
 for(const [seat,round] of [
  [{},{...finish}],
  [{mode:'sandbox',training:false},{...finish,training:false}],
  [{mode:'future',quick:true,training:false},{...finish,training:false}],
  [{quick:true,training:true},{...finish,training:true}],
  [{training:false},{...finish,training:true}],
  [{training:true},{...finish,training:false}],
  [{training:false},{...finish,training:null}],
  [{training:false,quick:1},{...finish,training:false}],
  [{training:false},{...finish,training:false,cause:'unknown'}],
  [{training:false},{...finish,training:false,ranking:[]}],
 ]){
  const x=fixture(seat,'night');
  x.paintRound(round,own);
  assert.equal(x.reward.hidden,true);
  assert.equal(x.reward.textContent,'');
 }
});

test('reward-note state clears on real overlay transitions and a new payout mode updates a cached result',()=>{
 const x=fixture({training:false},'night');
 x.paintRound({...finish,training:false},own);
 assert.equal(x.reward.textContent,conditionalProfile);
 x.scope.session.training=undefined;
 x.paintRound(finish,own); // Same title, ranking, mode label and cause; only note changes.
 assert.equal(x.reward.hidden,true);
 assert.equal(x.reward.textContent,'');
 x.scope.session.training=false;
 for(const phase of ['waiting','countdown','active','settling']){
  x.paintRound({...finish,training:false},own);
  x.paintRound({...finish,training:false,phase},own);
  assert.equal(x.reward.hidden,true,phase);
  assert.equal(x.reward.textContent,'');
  if(phase==='settling')assert.equal(x.$('overlay-text').textContent,'Сохраняем результат…');
 }
 x.paintRound({...finish,training:false},own);
 x.overlay('Связь прервалась. Переподключаюсь…');
 assert.equal(x.reward.hidden,true);
 assert.equal(x.reward.textContent,'');
 assert.match(fragment('function returnToLobby(', 'const locatorKey='),/setResultNotes\(\);/);
});

test('announces a verified result once per seat and round, without moving focus or speaking countdown',()=>{
 const x=fixture({},'ice'),live=x.$('round-announcement'),writes=[];
 let content='';
 Object.defineProperty(live,'textContent',{get:()=>content,set:value=>{writes.push(value);content=value;}});
 const focused={name:'existing-control'};x.scope.document.activeElement=focused;
 for(const phase of ['waiting','countdown','active','settling'])x.paintRound({...finish,phase,leftMs:18000},own);
 assert.deepEqual(writes,[]);
 x.paintRound(finish,own);
 assert.match(content,/Итоги раунда.*Твой результат: 7.*На время.*Лёд.*Время вышло/);
 assert.equal(writes.length,1);assert.equal(x.scope.document.activeElement,focused);
 // Retry/late result updates can repaint cards without repeating speech.
 x.scope.online=false;x.paintRound(finish,own);
 x.scope.online=true;x.paintRound({...finish,cause:'eliminated'},own);
 assert.equal(writes.length,1);
 x.paintRound({...finish,number:2,phase:'countdown'},own);assert.equal(content,'');
 x.paintRound({...finish,number:2,cause:'eliminated'},own);
 assert.match(content,/Все змейки выбыли/);assert.equal(writes.filter(Boolean).length,2);
 assert.equal(x.scope.document.activeElement,focused);
});

test('the same round number in a new room is a separate announcement',()=>{
 const x=fixture({},'night'),live=x.$('round-announcement');
 x.paintRound(finish,own);
 assert.match(live.textContent,/Ночной биом/);
 x.scope.session={id:own.id,mode:'timed'};
 const other={...own,score:12};
 x.paintRound({...finish,ranking:[other]},other);
 assert.match(live.textContent,/Твой результат: 12/);
 assert.match(html,/id="round-announcement" role="status" aria-live="polite" aria-atomic="true"/);
});

test('mixed old stylesheet omits the announcement rather than showing duplicate result text',()=>{
 const x=fixture({},'ice'),live=x.$('round-announcement');
 x.scope.getComputedStyle=()=>({getPropertyValue:()=>''});
 x.paintRound(finish,own);
 assert.equal(live.textContent,'');assert.equal(x.$('round-results').children.length,1);
 // The complete stylesheet can arrive later. The same genuine final may
 // be announced then, exactly once, without repainting the visible result.
 x.scope.getComputedStyle=()=>({getPropertyValue:()=> '1'});
 x.paintRound(finish,own);
 assert.match(live.textContent,/Итоги раунда.*Твой результат: 7/);
 const visible=x.$('round-results').children[0];
 x.paintRound(finish,own);
 assert.equal(x.$('round-results').children[0],visible);
});

test('Quick waiting differentiates an admitted human opponent, revert and actual countdown',()=>{
 const x=fixture({quick:true,arena:'ice'},'ice'),waiting={...finish,phase:'waiting',number:0,ranking:[]};
 const say=()=>x.$('overlay-text').textContent;
 const searching='Ищем соперника · Лёд…',paired='Соперник найден. Ждём подключения…';
 x.scope.snapshot.players=[own];x.paintRound(waiting,own);
 assert.equal(say(),searching);
 x.scope.snapshot.players=[own,{id:'bot-demo',bot:true}];x.paintRound(waiting,own);
 assert.equal(say(),searching,'bots are not opponents in Quick');
 x.scope.snapshot.players=[own,{id:'human-2',alive:false}];x.paintRound(waiting,own);
 assert.equal(say(),paired);assert.equal(x.$('leave').textContent,'Отменить поиск');
 assert.equal(x.$('boost').disabled,true);assert.equal(x.$('round-results').hidden,true);
 x.scope.snapshot.players=[own];x.paintRound(waiting,own);assert.equal(say(),searching);
 x.scope.snapshot.players=[own,{id:'human-3',alive:true}];
 x.paintRound({...waiting,phase:'countdown',number:1,leftMs:660},own);
 assert.equal(say(),'Старт через 1…');assert.equal(x.$('leave').textContent,'Выйти');
});

test('a guest in a regular room never sees Quick paired guidance',()=>{
 const x=fixture({},'ice'),waiting={...finish,phase:'waiting',number:0,ranking:[],host:'peer'};
 x.scope.snapshot.players=[own,{id:'peer'}];
 x.paintRound(waiting,own);
 assert.equal(x.$('overlay-text').textContent,'Ожидаем старта от хозяина комнаты');
});

test('only an authoritative ordinary timed final marks an appropriate profile shortcut',()=>{
 for(const [seat,frame,want,wantGuest='0'] of [
  [{training:false},{...finish,training:false},'1'],
  [{training:false,guestEntry:true},{...finish,training:false},'0','1'],
  [{quick:true,training:false,guestEntry:true},{...finish,training:false},'0'],
  [{training:true,guestEntry:true},{...finish,training:true},'0'],
  [{training:false,guestEntry:'true'},{...finish,training:false},'1'],
  [{quick:true,training:false},{...finish,training:false},'0'],
  [{training:true},{...finish,training:true},'0'],
  [{training:false},{...finish,training:true},'0'],
  [{training:false},{...finish,training:false,phase:'settling'},'0'],
  [{mode:'sandbox'},{...finish,training:false},'0'],
  [{training:false},{...finish,training:false,ranking:[]},'0']
 ]){
  const x=fixture(seat,'ice');x.paintRound(frame,own);
  assert.equal(x.reward.attributes.get('data-result-profile'),want);
  assert.equal(x.reward.attributes.get('data-result-guest'),wantGuest);
 }
});

test('settling explains leaving without implying saved ranks or a pending award',()=>{
 const x=fixture({training:false},'ice'),hint=x.$('settling-help');
 x.paintRound({...finish,phase:'settling'},own);
 assert.equal(hint.hidden,false);
 assert.equal(x.$('overlay-text').textContent,'Сохраняем результат…');
 assert.equal(x.$('round-results').hidden,true);
 assert.equal(x.reward.hidden,true);
 assert.equal(x.reward.attributes.get('data-result-profile'),'0');
 x.overlay('Переподключаюсь…');assert.equal(hint.hidden,true);
 x.paintRound({...finish,phase:'settling'},own);assert.equal(hint.hidden,false);
 x.paintRound({...finish,training:false},own);
 assert.equal(hint.hidden,true);
 assert.equal(x.reward.attributes.get('data-result-profile'),'1');
 x.paintRound({...finish,phase:'countdown'},own);assert.equal(hint.hidden,true);
 assert.match(html,/<p id="settling-help" hidden>Выход из комнаты не отменит сохранение результата\.<\/p>/);
});


test('ordinary guest final explains no coins without suggesting late login can change it',()=>{
 const x=fixture({training:false,guestEntry:true},'ice');
 x.paintRound({...finish,training:false},own);
 assert.match(x.reward.textContent,/вошёл в этот матч гостем.*не начислятся/);
 assert.match(x.reward.textContent,/войди в аккаунт, затем заново зайди в комнату или создай новую/);
 assert.equal(x.reward.attributes.get('data-result-guest'),'1');
 assert.equal(x.reward.attributes.get('data-result-profile'),'0');
 const old=fixture({training:false},'ice');
 old.paintRound({...finish,training:false},own);
 assert.match(old.reward.textContent,/Если за матч предусмотрена награда/);
 assert.equal(old.reward.attributes.get('data-result-guest'),'0');
});


test('an accepted round announces the final window once, clears the hint, and can announce the next round',()=>{
 const x=fixture({},'ice'),live=x.$('round-announcement'),goal=x.$('round-goal'),writes=[];
 let content='';
 Object.defineProperty(live,'textContent',{get:()=>content,set:value=>{writes.push(value);content=value;}});
 const active={...finish,phase:'active'};
 x.paintRound({...active,leftMs:10001},own);
 assert.match(goal.textContent,/с наибольшим счётом/);
 assert.equal(content,'');
 x.paintRound({...active,leftMs:10000},own);
 x.paintRound({...active,leftMs:7200},own);
 assert.equal(goal.textContent,'Последние 10 секунд');
 assert.equal(writes.filter(Boolean).length,1);
 x.paintRound({...active,phase:'settling'},own);
 assert.equal(goal.textContent,'Сохраняем итог матча');
 assert.equal(content,'');
 x.paintRound(finish,own);
 assert.match(content,/Итоги раунда/);
 x.paintRound({...active,number:2,leftMs:7000},own);
 assert.equal(content,'Последние секунды раунда.');
 assert.equal(writes.filter(line=>line==='Последние секунды раунда.').length,2);
});


test('waiting roster lists people, labels the host and self, and retains rows until the roster changes',()=>{
 const x=fixture();
 x.scope.snapshot.players=[own,{id:'host',nick:'Друг'},{id:'bot',nick:'Бот',bot:true}];
 const wait={...finish,phase:'waiting',host:'host'};
 x.paintRound(wait,own);
 const panel=x.$('waiting-roster'),title=x.$('waiting-roster-title'),list=x.$('waiting-roster-list');
 assert.equal(panel.hidden,false);
 assert.equal(title.textContent,'В комнате: 2');
 assert.deepEqual(list.children.map(line=>line.children.map(child=>child.textContent)),[['Я','Ты','Не готов'],['Друг','Хозяин','Не готов']]);
 const old=list.children;
 x.paintRound(wait,own);
 assert.equal(list.children,old);
 x.paintRound({...wait,lobby:{ready:['host'],queued:[]}},own);
 assert.equal(list.children[1].children.at(-1).textContent,'Готов');
 const last={...wait,lobby:{ready:['host'],queued:[]}};
 x.setClockPending(true);
 x.paintRound(last,own);
 assert.match(title.textContent,/Последний состав: 2/);
 assert.deepEqual(list.children.map(line=>line.children.map(child=>child.textContent)),[['Я','Ты'],['Друг','Хозяин']]);
 x.setClockPending(false);
 x.paintRound(last,own);
 assert.equal(title.textContent,'В комнате: 2');
 assert.equal(list.children[1].children.at(-1).textContent,'Готов');
 x.paintRound({...wait,host:'me'},own);
 assert.equal(list.children[0].children[1].textContent,'Ты · хозяин');
 x.paintRound({...wait,phase:'countdown'},own);
 assert.equal(panel.hidden,true);
 assert.equal(list.children.length,0);
});

test('room goals share the same copy without inventing a duration or mislabelling Quick',()=>{
 const waiting={...finish,phase:'waiting',number:0,ranking:[]};
 const ordinary='Закончи раунд с наибольшим счётом';
 const training='Потренируй повороты и рывок. Наград за тренировку нет.';
 for(const [seat,frame,want] of [
  [{},waiting,ordinary],
  [{training:true},waiting,training],
  [{},{...waiting,training:true},training],
  [{training:true},{...waiting,training:false},ordinary],
  [{quick:true,training:true},{...waiting,training:true},ordinary],
 ]){
  const x=fixture(seat,'night');
  x.paintRound(frame,own);
  assert.equal(x.$('round-goal').textContent,want);
  if(!seat.quick)assert.equal(x.$('overlay-text').textContent,want);
 }
});

test('an offline countdown never shows a number and cannot hide an accepted final',()=>{
 const x=fixture({},'night');
 x.setClockPending(true);
 const countdown={...finish,phase:'countdown',ranking:[],cause:null,leftMs:550};
 x.paintRound(countdown,own);
 assert.equal(x.$('round-clock').textContent,'—');
 assert.equal(x.$('overlay-text').textContent,'Ждём связи…');
 x.setClockPending(false);
 x.paintRound(countdown,own);
 assert.equal(x.$('overlay-text').textContent,'Старт через 1…');
 x.scope.navigator.onLine=false;
 x.paintRound(finish,own);
 assert.equal(x.$('round-clock').textContent,'Итоги');
 assert.equal(x.$('round-results').hidden,false);
 assert.equal(x.$('round-goal').textContent,'Раунд завершён');
});

test('room host connection status changes only for the waiting visitor and clears on return',()=>{
 const x=fixture();x.scope.snapshot.players=[own,{id:'host',nick:'Друг'}];
 const waiting={...finish,phase:'waiting',host:'host'};
 const lost={...waiting,lobby:{ready:[],queued:[],hostDisconnected:true}};
 const cue=x.$('room-host-connection'),button=x.$('room-ready-toggle');
 assert.match(html,/id="room-host-connection" role="status" aria-atomic="true"/);
 x.paintRound(waiting,own);assert.equal(cue.textContent,'');
 x.scope.document.activeElement=button;
 const updates=[];let current='';
 Object.defineProperty(cue,'textContent',{get:()=>current,set:v=>{current=v;updates.push(v);}});
 x.paintRound(lost,own);x.paintRound(lost,own);
 assert.match(cue.textContent,/Ждём переподключения/);
 assert.equal(updates.length,1);
 assert.equal(button.disabled,false);
 assert.equal(x.scope.document.activeElement,button);
 assert.equal(x.$('round-start').hidden,true);
 x.paintRound(waiting,own);assert.equal(cue.textContent,'');
 x.paintRound({...lost,phase:'active'},own);assert.equal(cue.textContent,'');
 x.paintRound({...lost,host:'me'},own);assert.equal(cue.textContent,'');
});


test('waiting rows distinguish a first stream and a lost stream, without changing ready or start controls',()=>{
 const x=fixture();x.scope.snapshot.players=[own,{id:'peer',nick:'Друг'}];
 const wait={...finish,phase:'waiting',host:'me'},list=x.$('waiting-roster-list');
 const start=x.$('round-start');x.scope.document.activeElement=start;
 x.paintRound({...wait,lobby:{ready:[],queued:[],connecting:['peer']}},own);
 assert.deepEqual(list.children[1].children.map(el=>el.textContent),['Друг','Подключается','Не готов']);
 assert.equal(start.hidden,false);assert.equal(x.scope.document.activeElement,start);
 x.paintRound({...wait,lobby:{ready:[],queued:[],disconnected:['peer']}},own);
 assert.deepEqual(list.children[1].children.map(el=>el.textContent),['Друг','Нет связи','Не готов']);
 x.paintRound({...wait,lobby:{ready:['peer'],queued:[]}},own);
 assert.deepEqual(list.children[1].children.map(el=>el.textContent),['Друг','Готов']);
 x.paintRound({...wait,lobby:{ready:[],queued:[],connecting:{},disconnected:'peer'}},own);
 assert.deepEqual(list.children[1].children.map(el=>el.textContent),['Друг','Не готов']);
});


test('timed host sees who will start when not all admitted players are connected',()=>{
 const x=fixture();x.scope.session.mode='timed';x.scope.snapshot.players=[own,{id:'peer',nick:'Гость'}];
 const wait={...finish,phase:'waiting',host:'me'},note=x.$('round-start-roster-note');
 x.paintRound({...wait,lobby:{startSeats:1}},own);
 assert.match(note.textContent,/Подключены: 1 из 2/);assert.equal(note.hidden,false);
 x.paintRound({...wait,lobby:{startSeats:2}},own);
 assert.equal(note.textContent,'Подключены: 2 из 2.');assert.equal(note.hidden,false);
 x.paintRound({...wait,host:'peer',lobby:{startSeats:1}},own);assert.equal(note.hidden,true);
 x.paintRound({...wait,phase:'active',lobby:{startSeats:1}},own);assert.equal(note.hidden,true);
});

test('final explains a fresh Quick search or the next round in the same room',()=>{
 for(const [seat,round,want,button] of [
  [{quick:true,training:false},finish,'Соперник может быть другим',true],
  [{training:false},finish,'в этой же комнате',true],
  [{training:false},{...finish,host:'peer'},'запускает хозяин',false],
  [{training:true},{...finish,training:true},'',true],
 ]){
  const x=fixture(seat,'night');
  x.paintRound(round,own);
  const note=x.$('result-replay');
  assert.equal(note.hidden,!want);
  assert.ok(note.textContent.includes(want));
  assert.equal(x.$('round-start').hidden,!button);
  x.paintRound({...round,phase:'countdown'},own);
  assert.equal(note.hidden,true);
 }
});


test('the accepted final remains visible while an ordinary room host reconnects',()=>{
 const x=fixture();x.scope.session.mode='timed';
 const round={...finish,host:'remote'};
 x.paintRound(round,own);
 const replay=x.$('result-replay'),rows=x.$('round-results');
 assert.match(replay.textContent,/Следующий раунд запускает хозяин/);
 const sameRows=rows.children;
 x.paintRound({...round,lobby:{hostDisconnected:true}},own);
 assert.match(replay.textContent,/У хозяина пропала связь/);
 assert.equal(rows.children,sameRows);
 assert.equal(x.$('round-start').hidden,true);
 x.paintRound(round,own);
 assert.match(replay.textContent,/Следующий раунд запускает хозяин/);
 x.paintRound({...round,host:'me'},own);
 assert.match(replay.textContent,/в этой же комнате/);
 assert.equal(x.$('round-start').hidden,false);
});

test('V2 final ranks and score margin say points, including a retained final',()=>{
 const x=fixture({},'night'),peer={id:'peer',nick:'Друг',score:4,rank:2};
 const played={...finish,ranking:[own,peer]};
 x.paintRound(played,own);
 assert.match(x.$('round-results').children[0].children[2].textContent,/7 ед\./);
 x.scope.snapshot.rules='v2';
 x.paintRound(played,own);
 const result=x.$('round-results').children[0];
 assert.match(result.children[2].textContent,/7 оч\./);
 assert.match(x.context.textContent,/Отрыв: 3 оч\./);
 x.scope.snapshot.round=played;
 assert.equal(x.retainShownFinal('Переподключаюсь…'),true);
 assert.equal(x.$('round-results').children[0],result);
 assert.match(result.children[2].textContent,/7 оч\./);
});

test('Quick announces a bot only from the accepted opponent or final ranking',()=>{
 const x=fixture({quick:true,training:false},'night'),bot={id:'bot-1',nick:'Иней',bot:true,alive:true,score:4,rank:2};
 const countdown={...finish,phase:'countdown',leftMs:2000,ranking:[]};
 x.scope.snapshot.players=[own,bot];
 x.paintRound(countdown,own);
 assert.match(x.$('overlay-text').textContent,/Соперник — бот/);
 assert.equal(x.$('quick-tag').dataset.botOpponent,'');
 assert.match(x.$('quick-tag').textContent,/Соперник — бот/);
 x.scope.snapshot.players=[own,{...bot,bot:false}];
 x.paintRound(countdown,own);
 assert.equal(x.$('overlay-text').textContent,'Старт через 2…');
 assert.equal(x.$('quick-tag').dataset.botOpponent,undefined);
 x.scope.snapshot.players=[own];
 x.paintRound({...finish,ranking:[own,bot]},own);
 assert.match(x.context.textContent,/Быстрый матч с ботом/);
 assert.equal(x.$('quick-tag').dataset.botOpponent,'');
 assert.equal(x.reward.textContent,'В этом режиме наград нет');
 x.paintRound({...finish,ranking:[own,{...bot,bot:false}]},own);
 assert.match(x.context.textContent,/Быстрый матч · 1 на 1/);
});

test('timed standings explicitly label a shared non-first place without changing ranks',()=>{
 const me={...own,rank:2};
 const leader={id:'leader',nick:'Лидер',score:9,rank:1};
 const coSecond={id:'peer',nick:'Сосед',score:me.score,rank:2};
 const ranking=[leader,me,coSecond];
 const x=fixture({},'ice');
 x.paintRound({...finish,ranking},me);
 assert.equal(x.$('overlay-text').textContent,'Твоё место: 2 (разделено)');
 assert.deepEqual(ranking.map(p=>p.rank),[1,2,2]);
 assert.match(x.$('round-announcement').textContent,/2 \(разделено\)/);
 const training=fixture({training:true},'ice');
 training.paintRound({...finish,ranking,training:true},me);
 assert.equal(training.$('overlay-text').textContent,'Твоё место: 2');
});

test('the live scores and final results own only overflow navigation keys',()=>{
 const handlers=new Map(),scope={$:id=>({addEventListener:(type,fn)=>handlers.set(id+':'+type,fn)})};
 runInNewContext(fragment('function scrollScoreList(', 'const directions='),scope);
 for(const id of ['scores','round-results']){
  const list={scrollHeight:220,clientHeight:100,scrollTop:0};
  const action=(key,extras={})=>{
   const event={currentTarget:list,key,defaultPrevented:false,preventDefault(){this.defaultPrevented=true;},...extras};
   handlers.get(id+':keydown')(event);return event.defaultPrevented;
  };
  assert.equal(action('PageDown'),true);assert.equal(list.scrollTop,88);
  assert.equal(action('End'),true);assert.equal(list.scrollTop,120);
  assert.equal(action('Home'),true);assert.equal(list.scrollTop,0);
  assert.equal(action('Tab'),false);assert.equal(action('Enter'),false);
  assert.equal(action('End',{ctrlKey:true}),false);
  assert.equal(action('PageDown',{isComposing:true}),false);
  list.scrollHeight=list.clientHeight;
  assert.equal(action('ArrowDown'),false,'a non-scrolling list leaves normal navigation alone');
 }
});

test('personal score is shown only for this seat and a multiplayer result; large tables offer a jump',()=>{
 const x=fixture();
 const peers=Array.from({length:4},(_,i)=>({id:'peer'+i,nick:'Друг'+i,score:99-i,rank:i+1}));
 const ownRow={...own,rank:5,score:0};
 for(const [ranking,personal,jump] of [[[own],'',false],[[...peers,ownRow],'Твой счёт: 0 оч.',true],[peers,'',false]]){
  x.scope.snapshot.rules='v2';
  x.paintRound({...finish,ranking},own);
  assert.equal(x.$('result-own-score').textContent,personal);
  assert.equal(x.$('result-personal').hidden,!personal);
  assert.equal(x.$('result-own-row').hidden,!jump);
 }
 x.paintRound({...finish,number:2,phase:'countdown',leftMs:1000},own);
 assert.equal(x.$('result-personal').hidden,true);
});

test('a focused spectator button transfers to final standings even when hiding clears focus',()=>{
 const x=fixture(),controls=x.$('spectator-switch'),next=x.$('spectator-next'),results=x.$('round-results');
 Object.defineProperty(controls,'hidden',{set(flag){if(flag&&x.scope.document.activeElement===next)x.scope.document.activeElement=null;}});
 x.overlay('Наблюдение',false,'',[],'','',false,false,false,{nick:'Друг',canSwitch:true});
 results.focus=opts=>{assert.equal(opts.preventScroll,true);x.scope.document.activeElement=results;};
 x.scope.document.activeElement=next;
 x.paintRound(finish,own);
 assert.equal(x.scope.document.activeElement,results);
});

test('spectator focus waits through saving only for the same final and if the player has not left the arena',()=>{
 for(const exit of ['none','focus','seat','round']){
  const x=fixture(),board=x.$('board'),next=x.$('spectator-next'),results=x.$('round-results');
  let moved=0;
  x.scope.focusArena=()=>{x.scope.document.activeElement=board;};
  results.focus=()=>{moved++;x.scope.document.activeElement=results;};
  const paint=r=>{x.scope.snapshot.round=r;x.paintRound(r,own);};
  x.overlay('Наблюдение',false,'',[],'','',false,false,false,{nick:'Друг',canSwitch:true});
  x.scope.document.activeElement=next;
  paint({...finish,phase:'settling',ranking:[]});
  assert.equal(x.scope.document.activeElement,board);
  assert.equal(moved,0);
  if(exit==='focus')x.scope.document.activeElement=x.$('leave');
  if(exit==='seat')x.scope.session={...x.scope.session};
  paint({...finish,number:exit==='round'?2:1});
  assert.equal(moved,exit==='none'?1:0,exit);
 }
});

test('only the first playable transition reveals the top, once per round and never for a hidden or queued seat',()=>{
 const x=fixture();
 const phase=(name,number,lobby)=>x.paintRound({...finish,phase:name,number,lobby},own);
 phase('waiting',1);
 phase('countdown',1);
 phase('countdown',1);
 phase('active',1);
 phase('active',1);
 phase('finished',1);
 phase('active',2);
 phase('active',2);
 assert.deepEqual(x.restorations,['1:countdown','2:active']);
 phase('finished',2);
 x.scope.document.hidden=true;
 phase('countdown',3);
 x.scope.document.hidden=false;
 phase('finished',3);
 phase('countdown',4,{queued:['me']});
 assert.deepEqual(x.restorations,['1:countdown','2:active']);
});
