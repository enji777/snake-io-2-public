import {requestTimeoutSignal} from '../public/recovery.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('../public/client.js',import.meta.url),'utf8');
const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
const quickCode=source.slice(source.indexOf('const quickWaitUi='),source.indexOf('const inputSent='));
const switchCode=source.slice(source.indexOf('async function openTrainingFromQuick('),source.indexOf("$('round-start').onclick="));
const ids=['quick-wait','quick-elapsed','quick-training','quick-offer','leave'];
const seat=Object.freeze({quick:true,id:'Original',room:'ABCDEF',token:'used only by fake transport'});
const sameWaiting={round:{phase:'waiting'},players:[{id:seat.id}]};
const readyAck={ok:true,status:200,json:async()=>({ok:true,trainingReady:true})};
function rig({omit=[]}={}){
 let now=101.25,serial=0;
 const document={hidden:false,activeElement:null};
 const elements=Object.fromEntries(ids.filter(id=>!omit.includes(id)).map(id=>[id,{
  hidden:id!=='leave',textContent:'',disabled:false,addEventListener(){},
 }]));
 elements['quick-rooms']={hidden:true,addEventListener(){}};
 elements['room-directory']={open:false,querySelector(){return {focus(){document.activeElement='rooms';}};}};
 const timers=new Map(),calls=[],statuses=[],lobby=[],joins=[];
 let resolver,rejecter;
 const scope={document,navigator:{onLine:true},online:true,session:seat,snapshot:sameWaiting,latestAt:now,
  $:id=>elements[id]??null,
  performance:{now:()=>now},setTimeout(fn,ms){timers.set(++serial,{fn,at:now+ms});return serial;},
  clearTimeout(id){timers.delete(id);},
  focusArena(){document.activeElement='arena';},
  endpoint:(s,path)=>'/room/'+s.room+'/'+path,auth:()=>({Authorization:'test own seat'}),
  AbortSignal,requestTimeoutSignal,
  fetch:(url,options)=>{calls.push({url,options});return new Promise((resolve,reject)=>{resolver=resolve;rejecter=reject;});},
  state:s=>statuses.push(s),
  returnToLobby(message){lobby.push(message);scope.session=null;},
  async joinRoom(intent){joins.push(intent);},
 };
 const api=runInNewContext(quickCode+'\n'+switchCode+
  '\n({observeQuickWait,pauseQuickWait,resetQuickWait,openTrainingFromQuick,exitSoloQuickFor,quickRecoveryCanContinue,park(){quickPageParked=true;resetQuickWait();}})',scope);
 return {...api,document,elements,scope,timers,calls,statuses,lobby,joins,
  fromStart(ms,{fresh=true,runTimers=true}={}){now=101.25+ms;if(fresh)scope.latestAt=now;
   if(!runTimers)return;
   for(const [id,job] of [...timers])if(job.at<=now){timers.delete(id);job.fn();}
  },
  respond(r){assert.ok(resolver);resolver(r);},
  fail(){assert.ok(rejecter);rejecter(new TypeError('fixture disconnected'));},
  offer(){api.observeQuickWait();this.fromStart(20_000);assert.equal(elements['quick-training'].hidden,false);},
 };
}

test('only one independent monotonic timer; exact 20 s offer; no automatic request',()=>{
 const r=rig();
 r.observeQuickWait();
 assert.equal(r.elements['quick-wait'].hidden,false);
 assert.equal(r.elements['quick-elapsed'].textContent,'0:00');
 assert.equal(r.timers.size,1);
 for(let i=0;i<30;i++)r.observeQuickWait();
 assert.equal(r.timers.size,1);
 r.fromStart(19_999);
 assert.equal(r.elements['quick-elapsed'].textContent,'0:19');
 assert.equal(r.elements['quick-training'].hidden,true);
 assert.equal(r.elements['quick-offer'].textContent,'');
 r.fromStart(20_000);
 assert.equal(r.elements['quick-elapsed'].textContent,'0:20');
 assert.equal(r.elements['quick-training'].hidden,false);
 assert.notEqual(r.elements['quick-offer'].textContent,'');
 r.fromStart(65_000);
 assert.equal(r.elements['quick-elapsed'].textContent,'1:05');
 assert.equal(r.calls.length,0);
 assert.equal(r.joins.length,0);
});

test('two authoritative seats, another mode, wrong owner and stale UI never suggest training',async()=>{
 for(const change of [
  r=>r.scope.session={...seat,quick:false},
  r=>r.scope.snapshot={...sameWaiting,players:[...sameWaiting.players,{id:'Peer'}]},
  r=>r.scope.snapshot={...sameWaiting,players:[{id:'Wrong'}]},
  r=>r.scope.snapshot={...sameWaiting,players:[{id:seat.id,bot:true}]},
  r=>r.scope.snapshot={...sameWaiting,round:{phase:'countdown'}},
  r=>r.scope.snapshot={...sameWaiting,round:{phase:'active'}},
  r=>r.scope.snapshot={...sameWaiting,round:{phase:'finished'}},
  r=>r.document.hidden=true,
  r=>r.scope.online=false,
  r=>r.scope.navigator.onLine=false,
 ]){
  const r=rig();r.offer();
  r.document.activeElement=r.elements['quick-training'];
  change(r);
  await r.openTrainingFromQuick(); // even before next paint
  assert.equal(r.calls.length,0);
  r.observeQuickWait();
  assert.equal(r.elements['quick-wait'].hidden,true);
  assert.equal(r.elements['quick-training'].hidden,true);
  assert.equal(r.elements['quick-offer'].textContent,'');
  assert.equal(r.document.activeElement,'arena');
  assert.equal(r.timers.size,0);
 }
 const parked=rig();parked.offer();parked.park();parked.observeQuickWait();
 assert.equal(parked.elements['quick-wait'].hidden,true);
 assert.equal(parked.timers.size,0);
});

test('terminal reset fences old timer; a new wait starts fresh',()=>{
 const r=rig();r.offer();
 const stale=[...r.timers.values()][0];
 r.resetQuickWait();r.observeQuickWait();stale.fn();
 assert.equal(r.elements['quick-elapsed'].textContent,'0:00');
 assert.equal(r.elements['quick-training'].hidden,true);
 r.fromStart(39_999);
 assert.equal(r.elements['quick-training'].hidden,true);
 r.fromStart(40_000);
 assert.equal(r.elements['quick-training'].hidden,false);
});

test('mixed old document skips missing optional markup safely',async()=>{
 for(const id of ids.slice(0,-1)){
  const r=rig({omit:[id]});
  r.observeQuickWait();r.fromStart(25_000);
  await r.openTrainingFromQuick();
  assert.equal(r.timers.size,0);
  assert.equal(r.calls.length,0);
  r.resetQuickWait();
 }
 assert.match(html,/id="quick-elapsed" role="timer" aria-live="off"/);
 assert.match(html,/id="quick-offer" role="status" aria-live="polite"/);
 assert.match(html,/type="button" id="quick-training"[^>]*hidden/);
});

test('only a deliberate single typed acknowledgement opens the new training lobby',async()=>{
 const r=rig();r.offer();
 const pending=r.openTrainingFromQuick();await r.openTrainingFromQuick();
 assert.equal(r.calls.length,1);
 assert.equal(r.calls[0].url,'/room/'+seat.room+'/leave-waiting');
 assert.equal(r.calls[0].options.method,'POST');
 assert.equal(r.elements.leave.disabled,true);
 assert.equal(r.joins.length,0);
 r.respond(readyAck);await pending;
 assert.deepEqual(r.lobby,[undefined]);
 assert.deepEqual(r.joins,['training']);
 assert.equal(r.elements.leave.disabled,false);
});

test('legacy, pair-race, or ambiguous responses never leave or create training',async()=>{
 for(const [response,message] of [
  [{ok:false,status:409,json:async()=>({error:'quick_already_matched'})},'продолжается'],
  [{ok:false,status:404,json:async()=>({error:'not_found'})},'не подтверждён'],
  [{ok:true,status:200,json:async()=>({ok:true})},'не подтверждён'],
  [{ok:true,status:200,json:async()=>{throw new SyntaxError('truncated');}},'не подтверждён'],
 ]){
  const r=rig();r.offer();
  const pending=r.openTrainingFromQuick();r.respond(response);await pending;
  assert.match(r.statuses[0],new RegExp(message));
  assert.equal(r.scope.session,seat);
  assert.equal(r.lobby.length+r.joins.length,0);
  assert.deepEqual(r.calls.map(x=>x.url),['/room/'+seat.room+'/leave-waiting']);
 }
});

test('late acknowledgement cannot navigate an unrelated arena or hidden page',async()=>{
 const r=rig();r.offer();
 const pending=r.openTrainingFromQuick();
 r.scope.session={...seat,room:'VWXYZ2'};r.respond(readyAck);await pending;
 assert.equal(r.lobby.length+r.joins.length,0);
 const parked=rig();parked.offer();
 const flight=parked.openTrainingFromQuick();parked.park();parked.respond(readyAck);await flight;
 assert.deepEqual(parked.lobby,['Поиск отменён. Тренировку можно открыть из меню.']);
 assert.equal(parked.joins.length,0);
});


test('a transport loss during a delayed valid cancel waits for ack instead of reconnecting old seat',async()=>{
 const r=rig();r.offer();
 const posted=r.openTrainingFromQuick();
 r.scope.online=false;r.resetQuickWait(); // atomic server leave closed the SSE
 let released=false;
 const oldStream=r.quickRecoveryCanContinue(seat,()=>r.scope.session===seat).then(x=>{
  released=true;return x;
 });
 r.fromStart(21_200); // a normal reconnect would already have been attempted
 await Promise.resolve();
 assert.equal(released,false);
 assert.equal(r.lobby.length+r.joins.length,0);
 r.respond(readyAck);await posted;
 assert.equal(await oldStream,false,'the old seat is already detached');
 assert.deepEqual(r.joins,['training']);
});

test('a broken stream resumes ordinary recovery after ambiguous cancel instead of requeueing',async()=>{
 const r=rig();r.offer();
 const posted=r.openTrainingFromQuick();
 r.scope.online=false;r.resetQuickWait();
 let released=false;
 const oldStream=r.quickRecoveryCanContinue(seat,()=>r.scope.session===seat).then(x=>{
  released=true;return x;
 });
 await Promise.resolve();
 assert.equal(released,false);
 r.fail();await posted;
 assert.equal(await oldStream,true,'same seat remains available to ordinary recovery');
 assert.equal(r.lobby.length+r.joins.length,0);
 assert.equal(r.calls.length,1,'no fallback or retransmission');
});

test('focus returns to the arena even when hiding the group synchronously clears focus',()=>{
 const r=rig();r.offer();
 r.document.activeElement=r.elements['quick-training'];
 Object.defineProperty(r.elements['quick-wait'],'hidden',{set(v){if(v)r.document.activeElement=null;}});
 r.scope.snapshot={...sameWaiting,players:[...sameWaiting.players,{id:'Peer'}]};
 r.observeQuickWait();
 assert.equal(r.document.activeElement,'arena');
});


test('same confirmed waiting seat preserves earned seconds across offline time, without counting the gap',async()=>{
 const r=rig();r.observeQuickWait();r.fromStart(12000);
 const stale=[...r.timers.values()][0];
 r.scope.online=false;r.pauseQuickWait();
 assert.equal(r.elements['quick-wait'].hidden,true);
 r.fromStart(25000);
 await r.openTrainingFromQuick();assert.equal(r.calls.length,0);
 r.scope.online=true;r.observeQuickWait();stale.fn();
 assert.equal(r.timers.size,1);assert.equal(r.elements['quick-elapsed'].textContent,'0:12');
 assert.equal(r.elements['quick-training'].hidden,true);
 r.fromStart(32999);assert.equal(r.elements['quick-training'].hidden,true);
 r.fromStart(33000);assert.equal(r.elements['quick-training'].hidden,false);
});

test('hidden time is not counted; a real intervening pairing resets the previous wait',()=>{
 const r=rig();r.observeQuickWait();r.fromStart(18000);
 r.document.hidden=true;r.pauseQuickWait();r.fromStart(30000);
 r.scope.snapshot={...sameWaiting,players:[...sameWaiting.players,{id:'Peer'}]};
 r.observeQuickWait();
 r.scope.snapshot=sameWaiting;r.document.hidden=false;r.observeQuickWait();
 assert.equal(r.elements['quick-elapsed'].textContent,'0:00');
 assert.equal(r.elements['quick-training'].hidden,true);
});

test('rooms opens only after confirmed cancellation, without any second admission',async()=>{
 const r=rig();r.observeQuickWait();
 assert.equal(r.elements['quick-rooms'].hidden,false);
 const pending=r.exitSoloQuickFor('rooms');
 await r.exitSoloQuickFor('rooms');assert.equal(r.calls.length,1);
 assert.equal(r.elements['room-directory'].open,false);
 r.respond(readyAck);await pending;
 assert.equal(r.elements['room-directory'].open,true);
 assert.equal(r.document.activeElement,'rooms');
 assert.deepEqual(r.joins,[]);
});

test('Quick freezes at the last confirmed wait when the feed goes silent, not counting the gap',async()=>{
 for(const lateTimer of [false,true]){
  const r=rig();r.observeQuickWait();
  for(let ms=1000;ms<=19_000;ms+=1000){r.fromStart(ms);r.observeQuickWait();}
  r.fromStart(21_000,{fresh:false,runTimers:!lateTimer});
  await r.exitSoloQuickFor('rooms');
  assert.equal(r.calls.length,0);
  assert.equal(r.elements['quick-wait'].hidden,!lateTimer);
  r.fromStart(24_000,{runTimers:!lateTimer});r.observeQuickWait();
  assert.equal(r.elements['quick-elapsed'].textContent,'0:19');
  assert.equal(r.elements['quick-rooms'].hidden,false);
  assert.equal(r.elements['quick-training'].hidden,true);
  r.fromStart(25_000);r.observeQuickWait();
  assert.equal(r.elements['quick-training'].hidden,false);
  assert.equal(r.calls.length,0);
 }
});
