import {requestTimeoutSignal} from '../public/recovery.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

const client=await readFile(new URL('../public/client.js',import.meta.url),'utf8');

function lobby(code='',arena='ice',failure={status:400,error:'test'},query='',fixture={}){
 const nodes=new Map(),document={body:{},hidden:false};
 document.activeElement=document.body;
 function $(id){
  if(!nodes.has(id)){
   const attributes=new Map();
   nodes.set(id,{id,textContent:'',disabled:false,hidden:false,dataset:{},focus(){document.activeElement=this;},addEventListener(){},
    setAttribute(k,v){attributes.set(k,v);},removeAttribute(k){attributes.delete(k);},
    getAttribute(k){return attributes.get(k)??null;}});
  }
  return nodes.get(id);
 }
 const form=$('join');
 const values=new Map();
 form.elements={room:{value:code,addEventListener(n,fn){if(n==='input')this.update=fn;else if(n==='paste')this.paste=fn;},
  setAttribute(k,v){values.set(k,v);},removeAttribute(k){values.delete(k);},focus(){this.focused=true;}},
  arena:{value:arena},mode:{value:'sandbox'},nick:{value:''}};
 const calls=[],urlUpdates=[],params=new URLSearchParams(query);
 const history={state:null,replaceState(_state,_title,url){urlUpdates.push(url);}};
 const location={origin:'https://game.example',pathname:'/online/',hash:'#test'};
 const ctx=runInNewContext(
  client.slice(client.indexOf('function friendCodeState('),client.indexOf('let session='))+
  client.slice(client.indexOf('const terminalMessages='),client.indexOf("$('lobby-access').onclick"))+
  client.slice(client.indexOf('let joiningRoom=false;'),client.indexOf('async function connect(s)'))+
  '\n({joinRoom,checkingRoom(state){selectedDirectoryCode=form.elements.room.value;checkingListedSelection=state;syncArenaOption();}})',
  {form,$,params,history,location,document,paintTrainingLobbyRecord(){},lessonEntry:$('lesson-enter'),wideEntry:null,wideChallengeEntry:null,session:null,lobbyTrigger:null,measuredTraining:null,
   URL,AbortController,setTimeout,clearTimeout,navigator:{onLine:true},...fixture,
   fetch:async(url,req)=>{
    calls.push({url,...JSON.parse(req.body)});
    return fixture.fetch?fixture.fetch(url,req):{ok:false,status:failure.status,json:async()=>({error:failure.error})};
   }}
 );
 return {$,form,calls,values,urlUpdates,document,...ctx};
}

test('solo creates the selected training arena without a name or friend code',async()=>{
 const x=lobby();
 assert.equal(x.$('solo').hidden,false);
 await Promise.all([x.$('solo').onclick(),x.$('quick').onclick()]);
 assert.deepEqual(x.calls,[{url:'/room',nick:'',code:'',mode:'training',arena:'ice'}]);
 assert.equal(x.$('solo').disabled,false);
 await x.$('quick').onclick();
 assert.equal(x.calls[1].mode,'quick');
});

test('friend code keeps the existing join action and hides conflicting shortcuts',async()=>{
 const x=lobby('MAC222');
 assert.equal(x.$('solo').hidden,true);
 assert.equal(x.$('quick').hidden,true);
 assert.equal(x.$('submit').textContent,'Войти в комнату');
 await x.joinRoom('regular');
 assert.deepEqual(x.calls,[{url:'/room',nick:'',code:'MAC222',mode:'sandbox',arena:'ice'}]);
 x.form.elements.room.value='';x.form.elements.room.update();
 assert.equal(x.$('submit').textContent,'Создать комнату');
 assert.equal(x.$('solo').hidden,false);
});

test('partial and malformed friend codes explain the requirement and never submit',async()=>{
 const x=lobby('MAC22');
 assert.equal(x.$('join-shortcuts').hidden,true);
 assert.equal(x.$('join-lesson').hidden,true);
 assert.equal(x.$('clear-friend-code').hidden,false);
 assert.equal(x.$('submit').disabled,true);
 assert.match(x.$('friend-code-note').textContent,/Допиши код/);
 assert.equal(x.values.get('aria-describedby'),'friend-code-note');
 x.form.onsubmit({preventDefault(){}});
 await x.joinRoom('regular');
 assert.deepEqual(x.calls,[]);
 x.form.elements.room.value='MAC220';x.form.elements.room.update();
 assert.equal(x.values.get('aria-invalid'),'true');
 assert.match(x.$('friend-code-note').textContent,/Проверь код/);
 await x.joinRoom('regular');
 assert.deepEqual(x.calls,[]);
 x.form.elements.room.value=' mac222 ';x.form.elements.room.update();
 assert.equal(x.$('submit').disabled,false);
 assert.equal(x.values.has('aria-invalid'),false);
 await x.joinRoom('regular');
 assert.equal(x.calls[0].code,'MAC222');
});

test('clear returns focus and creation actions, removing only the loaded room parameter',()=>{
 const x=lobby('MAC222','ice',undefined,'room=MAC222&source=invite');
 x.$('clear-friend-code').onclick();
 assert.equal(x.form.elements.room.value,'');
 assert.equal(x.form.elements.room.focused,true);
 assert.equal(x.$('join-shortcuts').hidden,false);
 assert.equal(x.$('join-lesson').hidden,false);
 assert.equal(x.$('clear-friend-code').hidden,true);
 assert.equal(x.$('friend-code-note').hidden,true);
 assert.equal(x.values.has('aria-describedby'),false);
 assert.equal(x.form.elements.mode.disabled,false);
 assert.equal(x.$('submit').disabled,false);
 assert.deepEqual(x.urlUpdates,['/online/?source=invite#test']);
 assert.deepEqual(x.calls,[]);
});

test('quick match rematch submits the quick intent rather than creating a regular room',async()=>{
 const nodes=new Map();
 const $=id=>{if(id==='room-refresh-client'||id.endsWith('-cue'))return null;if(!nodes.has(id))nodes.set(id,{disabled:false,attrs:new Map(),setAttribute(key,value){this.attrs.set(key,value);},removeAttribute(key){this.attrs.delete(key);}});return nodes.get(id);};
 const intents=[];
 let resetRoomActions;
 const ctxScope={$,document:{hidden:false},session:{quick:true},online:true,deviceControlsUnavailable:()=>false,snapshot:{round:{phase:'finished'}},roomActionFlights:new Map(),
  quickPageParked:false,quickTrainingFlight:null,quickRematchFlight:null,AbortSignal,requestTimeoutSignal,
  navigator:{onLine:true},gameInputPageActive:()=>true,
  endpoint:()=>'/old/leave',auth:()=>({}),
  fetch:async()=>({status:200,headers:{get:()=> 'application/json'},json:async()=>({ok:true})}),
  returnToLobby:()=>{resetRoomActions();ctxScope.session=null;},joinRoom:async intent=>intents.push(intent)};
 const continuation=client.slice(client.indexOf('function cancelQuickContinuation()'),client.indexOf('function confirmedSoloQuick('));
 resetRoomActions=runInNewContext(continuation+client.slice(client.indexOf('async function requeueFinishedQuick('),client.indexOf("$('respawn').onclick"))+'\nresetRoomActions',ctxScope);
 await $('round-start').onclick();
 assert.deepEqual(intents,['quick']);assert.equal($('round-start').disabled,false);
 assert.equal($('round-start').attrs.has('aria-disabled'),false);
});

test('expired staging access during join offers the code-entry action',async()=>{
 const x=lobby('','ice',{status:401,error:'staging_access_required'});
 await x.joinRoom('training');
 assert.match(x.$('lobby-status').textContent,/Истёк доступ к закрытому тесту/);
 assert.equal(x.$('lobby-access').hidden,false);
 assert.equal(x.$('solo').disabled,false);
});


test('a draining server offers a clear lobby explanation, without clearing the friend code',async()=>{
 const x=lobby('MAC222','ice',{status:503,error:'server_draining'});
 await x.joinRoom('regular');
 assert.equal(x.$('lobby-status').textContent,'Сервер завершает текущие матчи. Новые раунды пока недоступны.');
 assert.equal(x.$('lobby-access').hidden,true);
 assert.equal(x.form.elements.room.value,'MAC222');
 assert.equal(x.$('submit').disabled,false);
});


test('a focused failed admission offers explicit refresh without navigation',async()=>{
 let x;
 x=lobby('MAC222','ice',undefined,'',{
  fetch:async()=>{
   x.document.activeElement=x.document.body; // Native disabled control lost focus.
   return {ok:false,status:409,json:async()=>({error:'client_upgrade_required'})};
  }
 });
 x.$('submit').focus();
 await x.joinRoom('regular');
 assert.equal(x.document.activeElement,x.$('lobby-refresh-client'));
 assert.equal(x.$('lobby-refresh-client').hidden,false);
 assert.equal(x.calls.length,1);
});

test('slow admission announces once, stops waiting and does not replay a pending body',async()=>{
 const timers=new Map();
 let signal;
 const x=lobby('','ice',undefined,'',{
  setTimeout:(callback,delay)=>{timers.set(delay,callback);return delay;},
  clearTimeout:id=>timers.delete(id),
  fetch:async(_url,req)=>{
   signal=req.signal;
   return {ok:true,status:201,json:()=>new Promise((_resolve,reject)=>{
    req.signal.addEventListener('abort',()=>reject(req.signal.reason),{once:true});
   })};
  }
 });
 const wait=x.joinRoom('quick');
 await Promise.resolve();
 assert.equal(x.$('quick').disabled,true);
 timers.get(3000)();
 assert.match(x.$('lobby-status').textContent,/дольше обычного/);
 await x.joinRoom('regular');
 assert.equal(x.calls.length,1);
 timers.get(12000)();
 await wait;
 assert.equal(signal.aborted,true);
 assert.match(x.$('lobby-status').textContent,/Вход не подтверждён/);
 assert.equal(timers.size,0);
 assert.equal(x.$('quick').disabled,false);
 assert.equal(x.calls.length,1);
});

test('ambiguous Quick confirmation remains labeled with its original arena when choosing another',async()=>{
 const x=lobby('','ice',undefined,'',{
  crypto:{getRandomValues:array=>array.fill(3)},btoa,performance,AbortSignal,requestTimeoutSignal,
  setTimeout:()=>1,clearTimeout(){},
  fetch:async(url)=>url==='/room'?{ok:true,status:201,json:async()=>null}:
    {ok:false,status:404,json:async()=>({error:'not_found'})}
 });
 await x.joinRoom('quick');
 assert.equal(x.$('check-quick-admission').hidden,false);
 x.form.elements.arena.value='night';
 assert.equal(x.$('check-quick-admission').textContent,'Проверить прошлый поиск · Лёд');
 await x.$('check-quick-admission').onclick();
 assert.deepEqual(x.calls,[{url:'/room',nick:'',code:'',mode:'quick',arena:'ice'},{url:'/quick-admission'}]);
 assert.equal(x.form.elements.arena.value,'night');
});

test('known offline admission preserves a previously unconfirmed Quick request without replaying either POST',async()=>{
 const navigator={onLine:true};
 const x=lobby('','ice',undefined,'',{
  navigator,crypto:{getRandomValues:array=>array.fill(3)},btoa,performance,AbortSignal,requestTimeoutSignal,
  setTimeout:()=>1,clearTimeout(){},
  fetch:async(url)=>url==='/room'?{ok:true,status:201,json:async()=>null}:
    {ok:false,status:404,json:async()=>({error:'not_found'})}
 });
 await x.joinRoom('quick');
 navigator.onLine=false;
 await x.joinRoom('quick');
 await x.joinRoom('training');
 await x.joinRoom('regular');
 await x.$('check-quick-admission').onclick();
 assert.deepEqual(x.calls,[{url:'/room',nick:'',code:'',mode:'quick',arena:'ice'}]);
 assert.match(x.$('lobby-status').textContent,/Запрос не отправлен/);
 assert.equal(x.$('check-quick-admission').hidden,false);
 navigator.onLine=true;
 await x.$('check-quick-admission').onclick();
 assert.deepEqual(x.calls.map(row=>row.url),['/room','/quick-admission']);
});

test('training and Quick handoffs use the arena of the prior seat',async()=>{
 const x=lobby('','night');
 await x.joinRoom('training',false,false,null,'ice');
 await x.joinRoom('quick',false,false,null,'ice');
 assert.deepEqual(x.calls.map(({mode,arena})=>[mode,arena]),[['training','ice'],['quick','ice']]);
 assert.equal(x.form.elements.arena.value,'night');
});

test('editing an invitation to another room removes only the stale room query',async()=>{
 const x=lobby('MAC222','ice',undefined,'room=MAC222&source=invite');
 x.form.elements.room.value=' mac222 ';x.form.elements.room.update();
 assert.deepEqual(x.urlUpdates,[]);
 x.form.elements.room.value='MAC223';x.form.elements.room.update();
 assert.deepEqual(x.urlUpdates,['/online/?source=invite#test']);
 assert.deepEqual(x.calls,[]);
 await x.joinRoom('regular');
 assert.equal(x.calls[0].code,'MAC223');
});

test('pasting one local game link extracts the code only, never submits or reads another origin',async()=>{
 const x=lobby('MAC222','ice',undefined,'room=MAC222&source=invite'),room=x.form.elements.room;
 const paste=value=>{
  let prevented=false;
  room.paste({clipboardData:{getData:()=>value},preventDefault:()=>{prevented=true;}});
  return prevented;
 };
 for(const value of ['https://elsewhere.example/online/?room=MAC223',
  'https://game.example/online/?room=MAC223&room=MAC224','https://game.example/wrong/?room=MAC223',
  'https://game.example/online/?room=MAC220','https://someone@game.example/online/?room=MAC223']){
  assert.equal(paste(value),true);
  assert.equal(room.value,'MAC222');
  assert.match(x.$('friend-code-note').textContent,/Код не изменился/);
  assert.deepEqual(x.urlUpdates,[]);
 }
 assert.equal(paste('MAC223'),false,'ordinary browser code paste is untouched');
 assert.equal(paste('https://game.example/online/?room=mac223&source=other#ignored'),true);
 assert.equal(room.value,'MAC223');
 assert.deepEqual(x.urlUpdates,['/online/?source=invite#test']);
 assert.deepEqual(x.calls,[]);
});


test('selected room waits for an online fresh list and never auto-joins',async()=>{
 const x=lobby('MAC222');
 x.checkingRoom('offline');
 assert.equal(x.$('submit').getAttribute('aria-disabled'),'true');
 assert.match(x.$('friend-code-note').textContent,/Нет связи/);
 await x.joinRoom('regular');
 assert.equal(x.calls.length,0);
 x.$('room-directory').open=false;
 x.checkingRoom(true);
 assert.match(x.$('friend-code-note').textContent,/Проверь комнату перед входом/);
 await x.joinRoom('regular');
 assert.equal(x.calls.length,0);
 x.$('room-directory').open=true;
 x.checkingRoom(true);
 assert.match(x.$('friend-code-note').textContent,/Проверяю комнату/);
 await x.joinRoom('regular');
 assert.equal(x.calls.length,0);
 x.checkingRoom('unconfirmed');
 assert.match(x.$('friend-code-note').textContent,/Не удалось подтвердить комнату/);
 await x.joinRoom('regular');
 assert.equal(x.calls.length,0);
 x.checkingRoom(false);
 assert.equal(x.$('submit').getAttribute('aria-disabled'),null);
 assert.equal(x.calls.length,0);
 await x.joinRoom('regular');
 assert.equal(x.calls.length,1);
});


test('Neon Arcade previews Ice without changing the quick-match format note',()=>{
 const ice=lobby('','ice'),night=lobby('','night');
 assert.equal(ice.$('arcade-hero').dataset.arena,'ice');
 assert.equal(ice.$('title').textContent,'Лёд');
 assert.match(ice.$('arcade-arena-tip').textContent,/отпускай рывок/);
 assert.equal(ice.$('arcade-arena-tip').hidden,false);
 assert.equal(night.$('arcade-hero').dataset.arena,'night');
 assert.equal(night.$('arcade-arena-tip').hidden,true);
 assert.equal(ice.$('quick-mode-note').textContent,night.$('quick-mode-note').textContent);
});

test('room allocation refusal offers the directory only for creating or searching',async()=>{
 const cap={status:503,error:'room_limit'};
 for(const [mode,label] of [['regular','Сейчас нельзя открыть новую комнату.'],['quick','Новый быстрый матч сейчас не открыть.'],['training','Новую онлайн-тренировку сейчас не открыть.']]){
  const x=lobby('','ice',cap);
  await x.joinRoom(mode);
  assert.equal(x.calls.length,1);
  assert.match(x.$('lobby-status').textContent,new RegExp('^'+label));
  assert.equal(x.$('lobby-browse-existing-rooms').hidden,false);
 }
 const coded=lobby('MAC222','ice',cap);
 await coded.joinRoom('regular');
 assert.equal(coded.$('lobby-browse-existing-rooms').hidden,true);
});
