import {requestTimeoutSignal} from '../public/recovery.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

const client=await readFile(new URL('../public/client.js',import.meta.url),'utf8');
const code=client.slice(client.indexOf('let roomRefreshOffer='),client.indexOf('async function exitRoom('));

function fixture(){
 const buttons=Object.fromEntries(['round-start','respawn','leave','status'].map(id=>[id,{disabled:false,textContent:'В сети',attrs:new Map(),
  setAttribute(name,value){this.attrs.set(name,value);},removeAttribute(name){this.attrs.delete(name);}}]));
 const old={room:'old'},next={room:'new'};
 const requests=[],notes=[],events=[];
 let clickRefresh;
 buttons['room-refresh-client']={hidden:true,disabled:false,addEventListener(_type,fn){clickRefresh=fn;}};
 const navigations=[];

 const scope={AbortSignal,requestTimeoutSignal,session:old,roomActionFlights:new Map(),document:{activeElement:buttons.respawn},angle:1,pose:{},online:true,deviceControlsUnavailable:()=>false,snapshot:{round:{phase:'waiting',number:1}},gameInputPageActive:()=>true,location:{reload(){navigations.push('reload');}},
  $:id=>buttons[id],auth:()=>({}),admissionProtocol:{},refreshHint:'refresh',drainHint:'drain',errors:{},
  endpoint:(seat,verb)=>seat.room+'/'+verb,focusArena:()=>events.push('focus'),
  clearGameInput:()=>events.push('reset'),sendControl:()=>events.push('input'),state:x=>notes.push(x),
  fetch:(url,opts)=>{const pending=Promise.withResolvers();requests.push({url,opts,...pending});return pending.promise;},
  requeueFinishedQuick:()=>Promise.resolve()
 };
 const api=runInNewContext(code+'\n({resetRoomActions,syncRoomRefreshOffer,syncRoomActionButtons,noteRespawnSnapshot})',scope);
 return {scope,buttons,requests,notes,events,next,noteRespawn:api.noteRespawnSnapshot,reset:api.resetRoomActions,syncButtons:api.syncRoomActionButtons,sync:api.syncRoomRefreshOffer,navigations,clickRefresh:()=>clickRefresh({currentTarget:buttons['room-refresh-client']})};
}

for(const variant of ['success','http-error','rejection']){
 test('old respawn '+variant+' cannot alter new room controls or status',async()=>{
  const x=fixture(),pending=x.buttons.respawn.onclick();
  assert.equal(x.buttons.respawn.disabled,false);
  assert.equal(x.buttons.respawn.attrs.get('aria-disabled'),'true');
  assert.deepEqual(x.events,[]);
  await x.buttons.respawn.onclick();
  assert.equal(x.requests.length,1);
  x.reset();x.scope.session=x.next;
  assert.equal(x.buttons.respawn.disabled,false);
  const own=x.buttons.respawn.onclick();
  assert.deepEqual(x.requests.map(r=>r.url),['old/respawn','new/respawn']);
  if(variant==='rejection')x.requests[0].reject(new Error('old network'));
  else x.requests[0].resolve({ok:variant==='success'});
  await pending;
  assert.deepEqual(x.events.filter(v=>v!=='focus'),[]);
  assert.deepEqual(x.notes,[]);
  assert.equal(x.scope.angle,1);
  assert.equal(x.buttons.respawn.attrs.get('aria-disabled'),'true');
  x.requests[1].resolve({ok:true,json:async()=>({ok:true})});
  await own;
  assert.deepEqual(x.events.filter(v=>v!=='focus'),['reset','input']);
  assert.equal(x.scope.angle,0);
  assert.equal(x.buttons.respawn.disabled,false);
  assert.equal(x.buttons.respawn.attrs.has('aria-disabled'),false);
 });
}
test('completion of a prior start may not unlock a new pending start',async()=>{
 const x=fixture(),pending=x.buttons['round-start'].onclick();
 x.reset();x.scope.session=x.next;
 const own=x.buttons['round-start'].onclick();
 x.requests[0].resolve({ok:false,json:async()=>({error:'old'})});await pending;
 assert.equal(x.buttons['round-start'].attrs.get('aria-disabled'),'true');
 assert.deepEqual(x.notes,[]);
 await x.buttons['round-start'].onclick();
 assert.equal(x.requests.length,2);
 x.requests[1].resolve({ok:true,json:async()=>({ok:true})});await own;
 assert.equal(x.buttons['round-start'].disabled,false);
 assert.deepEqual(x.requests.map(r=>r.url),['old/start-round','new/start-round']);
});

test('refused start permits explicit refresh only for the same waiting phase',async()=>{
 const x=fixture(),pending=x.buttons['round-start'].onclick();
 x.requests[0].resolve({status:409,ok:false,json:async()=>({error:'client_upgrade_required'})});
 await pending;
 assert.equal(x.buttons['room-refresh-client'].hidden,false);
 assert.deepEqual(x.navigations,[]);
 x.scope.snapshot.round={phase:'active',number:1};
 x.clickRefresh();
 assert.deepEqual(x.navigations,[]);
 x.sync(x.scope.snapshot.round);
 assert.equal(x.buttons['room-refresh-client'].hidden,true);
});

test('round commands wait for a usable connection even after an outstanding request settles',async()=>{
 const x=fixture(),start=x.buttons['round-start'];
 const pending=start.onclick();
 x.scope.deviceControlsUnavailable=()=>true;
 x.syncButtons();
 x.requests[0].resolve({ok:true,json:async()=>({ok:true})});await pending;
 assert.equal(start.disabled,true);
 assert.equal(x.buttons.respawn.disabled,true);
 await start.onclick();await x.buttons.respawn.onclick();
 assert.equal(x.requests.length,1);
 x.scope.deviceControlsUnavailable=()=>false;
 x.scope.online=false;
 x.syncButtons();
 assert.equal(start.disabled,true);
 x.scope.online=true;
 x.syncButtons();
 assert.equal(start.disabled,false);
 assert.equal(x.buttons.respawn.disabled,false);
 assert.equal(x.requests.length,1);
});

test('room actions bound the HTTP wait; accepted round advancement wins over a lost start response',async()=>{
 const x=fixture(),start=x.buttons['round-start'];
 const pending=start.onclick();
 assert.ok(x.requests[0].opts.signal instanceof AbortSignal);
 x.scope.snapshot.round={phase:'active',number:1};
 x.requests[0].reject(new Error('reply_lost'));await pending;
 assert.equal(start.disabled,false);
 assert.deepEqual(x.notes,[]);
 assert.equal(x.requests.length,1);
});
test('unconfirmed room action explains missing HTTP reply without retrying',async()=>{
 const x=fixture(),start=x.buttons['round-start'];
 const pending=start.onclick();
 x.requests[0].reject(new Error('reply_lost'));await pending;
 assert.deepEqual(x.notes,['Нет ответа на запуск. Проверь состояние раунда перед повтором.']);
 assert.equal(start.disabled,false);
 assert.equal(x.requests.length,1);
});

for(const outcome of ['lost','late-success']){
 test('an observed revival settles the display even after a second death: '+outcome,async()=>{
  const x=fixture(),pending=x.buttons.respawn.onclick();
  x.noteRespawn({alive:true});
  x.noteRespawn({alive:false});
  if(outcome==='lost')x.requests[0].reject(new Error('late_timeout'));
  else x.requests[0].resolve({ok:true});
  await pending;
  assert.equal(x.buttons.respawn.disabled,false);
  assert.deepEqual(x.notes,[]);
  assert.deepEqual(x.events,[]);
  assert.equal(x.scope.angle,1);
  assert.equal(x.requests.length,1);
 });
}


test('start uses only the last accepted ordinary roster; refusal does not replay the request',async()=>{
 const x=fixture(),token='a'.repeat(24),next='b'.repeat(24);
 x.scope.session.mode='timed';
 x.scope.errors.roster_changed='Состав комнаты изменился';
 x.scope.snapshot.round.lobby={startRoster:token};
 x.scope.document.activeElement=x.buttons['round-start'];
 const first=x.buttons['round-start'].onclick();
 assert.equal(x.requests[0].opts.headers['X-Snake-Start-Roster'],token);
 x.scope.snapshot.round.lobby={startRoster:next};
 x.requests[0].resolve({ok:false,status:409,json:async()=>({error:'roster_changed'})});
 await first;
 assert.equal(x.requests.length,1);
 assert.equal(x.scope.document.activeElement,x.buttons['round-start']);
 assert.deepEqual(x.notes,['Состав комнаты изменился']);
 const second=x.buttons['round-start'].onclick();
 assert.equal(x.requests[1].opts.headers['X-Snake-Start-Roster'],next);
 x.requests[1].resolve({ok:true,status:200,json:async()=>({ok:true})});await second;
 for(const [training,roster] of [[true,next],[false,'old unsupported']]){
  x.scope.session.training=training;x.scope.snapshot.round.lobby={startRoster:roster};
  const retry=x.buttons['round-start'].onclick(),req=x.requests.at(-1);
  assert.equal(Object.hasOwn(req.opts.headers,'X-Snake-Start-Roster'),false);
  req.resolve({ok:true,status:200,json:async()=>({ok:true})});await retry;
 }
});
