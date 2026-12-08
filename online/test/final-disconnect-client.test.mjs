import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

const client=await readFile(new URL('../public/client.js',import.meta.url),'utf8');
const source=client.slice(client.indexOf('function retainShownFinal('),client.indexOf('function sendControl('));
const ranking=[{id:'one',rank:1,score:17}];
function fixture({guestOffer=false,phase='finished',hidden=false,rankingVisible=true,result=ranking,session={id:'one'},shown=true,number=1}={}){
 const nodes={'round-results':{hidden:!rankingVisible},overlay:{hidden},'overlay-text':{textContent:'Твой результат: 17'}};
 const frames=[],messages=[];
 const fn=runInNewContext(source+'\nretainShownFinal',{
  snapshot:{round:{phase,number,ranking:result}},session,$:id=>nodes[id],
  shownFinal:shown&&{seat:session||{},number:1,title:'Твой результат: 17',ranking,context:'На время',note:'Статус награды в профиле',rewardProfile:!guestOffer,guestOffer,replay:'Новый раунд пройдёт в этой же комнате.'},
  overlay:(...args)=>frames.push(args),state:message=>messages.push(message),
  roundResultContext:()=> 'На время',roundRewardNote:()=> 'Статус награды в профиле'
 });
 return {fn,frames,messages};
}

test('accepted visible final remains after connection loss without a rematch button',()=>{
 const f=fixture();
 assert.equal(f.fn('Переподключаюсь…'),true);
 assert.equal(f.frames.length,1);
 assert.deepEqual(f.frames[0],['Твой результат: 17',false,'',ranking,'На время','Статус награды в профиле',true,false,false,null,'Новый матч станет доступен после восстановления связи.']);
 assert.deepEqual(f.messages,['Переподключаюсь…']);
});
test('a pending or never painted final is not drawn on disconnect',()=>{
 for(const cases of [{phase:'settling'},{phase:'active'},{hidden:true},{rankingVisible:false},{shown:false},{session:null},{number:2}]){
  const f=fixture(cases);
  assert.equal(f.fn('Нет связи'),false);
  assert.deepEqual(f.frames,[]);assert.deepEqual(f.messages,[]);
 }
});
test('a later unpainted snapshot cannot substitute its ranking for the shown result',()=>{
 const f=fixture({result:[{id:'one',rank:1,score:999}]});
 assert.equal(f.fn('Нет связи'),true);
 assert.equal(f.frames[0][3][0].score,17);
});

test('retry exhaustion and terminal room errors preserve a previously accepted final, not access state',()=>{
 assert.match(client,/reason==='access'\|\|!retainShownFinal\(terminalMessages\[reason\],false\)/);
 assert.match(client,/!retainShownFinal\('Связь не восстановилась\.',false\)/);
 assert.match(client,/if\(!retainShownFinal\('Переподключаюсь…'\)\)/);
});


test('a definitively closed match explains how to leave without promising a retry',()=>{
 const f=fixture({guestOffer:true});
 assert.equal(f.fn('Связь не восстановилась.',false),true);
 assert.equal(f.frames[0].at(-1),'Нажми «Выйти», чтобы вернуться в меню и выбрать новый матч.');
 assert.deepEqual(f.frames[0].slice(2,4),['',ranking]);
 assert.deepEqual(f.frames[0].slice(6,9),[false,false,true]);
 assert.deepEqual(f.messages,['Связь не восстановилась.']);
});

test('an accepted ordinary guest result retains the future-match offer during reconnect',()=>{
 const f=fixture({guestOffer:true});
 assert.equal(f.fn('Переподключаюсь…'),true);
 assert.deepEqual(f.frames[0].slice(6,9),[false,false,true]);
});

test('disconnect clears an unverified active clock but never edits accepted final text',()=>{
 const clock={textContent:'0:08',labels:new Map(),setAttribute(key,value){this.labels.set(key,value);}};
 const note={textContent:'',hidden:true},goal={textContent:'Последние 10 секунд'};
 const bar={hidden:false,classList:new Set(['closing'])};
 bar.classList.contains=bar.classList.has.bind(bar.classList);
 bar.classList.toggle=(key,on)=>on?bar.classList.add(key):bar.classList.delete(key);
 const nodes={'round-clock':clock,'round-link-note':note,'round-goal':goal,'round-bar':bar};
 const fragment=client.slice(client.indexOf('function syncClockSemantics('),client.indexOf('function setResultNotes('))+
   client.slice(client.indexOf('function paintLinkInterruption('),client.indexOf('function retainShownFinal('))+
   client.slice(client.indexOf('function paintRoundClock('),client.indexOf('function hidePracticeBest('));
 const scope={$:id=>nodes[id]??null,online:true,deviceControlsUnavailable:()=>true,
  roundRu:{clockUnavailable:'Время недоступно без связи'},
  paintRoundDeadline:(r,closing,missing)=>{if(missing)goal.textContent='Раунд не на паузе';}};
 const paint=runInNewContext(fragment+'\npaintLinkInterruption',scope);
 paint({phase:'active'});
 assert.equal(clock.textContent,'—');
 assert.equal(goal.textContent,'Раунд не на паузе');
 assert.equal(bar.classList.has('closing'),false);
 assert.equal(clock.labels.get('aria-label'),'Время недоступно без связи');
 assert.match(note.textContent,/Раунд продолжается без паузы/);
 assert.equal(note.hidden,false);
 paint();
 assert.equal(clock.textContent,'—','only accepted snapshots may restore seconds');
 assert.equal(clock.labels.get('aria-label'),'Время недоступно без связи','only an accepted frame restores the clock label');
 assert.equal(note.hidden,true);
 clock.textContent='Сохранение';
 paint({phase:'settling'});
 assert.equal(clock.textContent,'Сохранение');
 assert.equal(note.textContent,'Обрыв связи не отменяет сохранение результата.');
 clock.textContent='Итоги';
 paint({phase:'finished'});
 assert.equal(clock.textContent,'Итоги');
 assert.equal(note.hidden,true);
 const old=runInNewContext(fragment+'\npaintLinkInterruption',{$:()=>null,paintRoundClock(){}});
 assert.doesNotThrow(()=>old({phase:'countdown'}));
});
