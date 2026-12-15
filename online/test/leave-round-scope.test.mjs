import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const js=readFileSync(new URL('../public/client.js',import.meta.url),'utf8');

function rig(){
 const seat={id:'player',mode:'timed'};
 const listeners={};
 const modal={open:false,close(){this.open=false;},showModal(){this.open=true;},addEventListener(type,fn){listeners[type+'Modal']=fn;}};
 const el={'leave-confirm':modal,leave:{disabled:false},
  'leave-accept':{addEventListener(_type,fn){listeners.accept=fn;}},
  'leave-cancel':{addEventListener(_type,fn){listeners.cancel=fn;}}};
 const exits=[],focus=[];
 const scope={$:key=>el[key],session:seat,quickTrainingFlight:null,quickPageParked:false,awaitingNetworkSnapshot:false,navigator:{onLine:true},document:{hidden:false},
  canvas:{focus(options){focus.push(options.preventScroll);}},focusArena(){focus.push(true);},
  snapshot:{round:{phase:'active',number:1},players:[{id:seat.id,alive:true}]},
  exitRoom(){exits.push(scope.session);}};
 const api=runInNewContext(js.slice(js.indexOf('const leaveConfirmation='),js.indexOf('const shareButton='))+
  '\n({syncLeaveConfirmation})',scope);
 return {...api,scope,modal,button:el.leave,listeners,exits,focus,seat};
}

test('accepted finals dismiss leave prompt and the old OK cannot exit',()=>{
 const r=rig();
 r.button.onclick();assert.equal(r.modal.open,true);
 r.scope.snapshot.round={phase:'settling',number:1};
 r.syncLeaveConfirmation(r.scope.snapshot.round);
 assert.equal(r.modal.open,false);r.listeners.accept();assert.deepEqual(r.exits,[]);
});

test('same round can confirm; different round or seat cannot confirm even before repaint',()=>{
 for(const change of [
  r=>{r.scope.snapshot.round={phase:'active',number:2};},
  r=>{r.scope.session={...r.seat};}
 ]){
  const r=rig();r.button.onclick();change(r);r.listeners.accept();
  assert.equal(r.modal.open,false);assert.deepEqual(r.exits,[]);
 }
 const r=rig();r.button.onclick();r.syncLeaveConfirmation(r.scope.snapshot.round);
 assert.equal(r.modal.open,true);r.listeners.accept();
 assert.equal(r.modal.open,false);assert.deepEqual(r.exits,[r.seat]);
});

test('active Quick requires confirmation, queued Quick and active training still exit directly',()=>{
 const quick=rig();quick.seat.quick=true;
 quick.button.onclick();
 assert.equal(quick.modal.open,true);
 quick.listeners.cancel();
 assert.equal(quick.modal.open,false);
 assert.equal(quick.exits.length,0);
 quick.button.onclick();quick.listeners.accept();
 assert.deepEqual(quick.exits,[quick.seat]);
 for(const flag of ['quick','training']){
  const one=rig();one.seat[flag]=true;
  if(flag==='quick')one.scope.snapshot.round.phase='waiting';
  one.button.onclick();
  assert.equal(one.modal.open,false);
  assert.deepEqual(one.exits,[one.seat]);
 }
});

test('the countdown prompt survives start of the same round and still expires before a different round',()=>{
 for(const quick of [false,true]){
  const r=rig();r.seat.quick=quick;
  r.scope.snapshot.round.phase='countdown';
  r.button.onclick();assert.equal(r.modal.open,true);
  r.scope.snapshot.round.phase='active';r.syncLeaveConfirmation(r.scope.snapshot.round);
  assert.equal(r.modal.open,true);
  r.listeners.accept();assert.deepEqual(r.exits,[r.seat]);
 }
 const old=rig();old.seat.quick=true;
 old.scope.snapshot.round.phase='countdown';old.button.onclick();
 old.scope.snapshot.round={phase:'countdown',number:2};
 old.syncLeaveConfirmation(old.scope.snapshot.round);old.listeners.accept();
 assert.equal(old.modal.open,false);assert.deepEqual(old.exits,[]);
});

test('Stay or Escape returns the keyboard to the arena only for the same visible round',()=>{
 for(const escape of [true,false]){
  const r=rig();r.button.onclick();
  if(escape)r.listeners.cancelModal({preventDefault(){}});
  else r.listeners.cancel();
  assert.deepEqual(r.focus,[true]);assert.deepEqual(r.exits,[]);
  assert.equal(r.modal.open,false);
 }
 for(const change of [r=>{r.scope.document.hidden=true;},r=>{r.scope.snapshot.round.number=2;}]){
  const r=rig();r.button.onclick();change(r);r.listeners.cancel();
  assert.deepEqual(r.focus,[]);assert.deepEqual(r.exits,[]);
 }
 const r=rig();r.button.onclick();r.syncLeaveConfirmation({phase:'finished',number:1});
 assert.deepEqual(r.focus,[]);assert.deepEqual(r.exits,[]);
});

test('hidden, parked or offline branches cannot submit an earlier leave choice',()=>{
 for(const change of [
  scope=>{scope.document.hidden=true;},scope=>{scope.quickPageParked=true;},
  scope=>{scope.navigator.onLine=false;}
 ]){
  const r=rig();r.button.onclick();assert.equal(r.modal.open,true);
  change(r.scope);r.listeners.accept();
  assert.equal(r.modal.open,false);assert.deepEqual(r.exits,[]);
 }
 const fresh=rig();fresh.scope.navigator.onLine=false;fresh.button.onclick();
 assert.equal(fresh.modal.open,true);fresh.listeners.accept();
 assert.deepEqual(fresh.exits,[fresh.seat]);
});

test('a stale feed invalidates the old choice, without blocking a new explicit exit',()=>{
 const r=rig();r.button.onclick();assert.equal(r.modal.open,true);
 r.scope.awaitingNetworkSnapshot=true;
 r.listeners.accept();
 assert.equal(r.modal.open,false);assert.deepEqual(r.exits,[]);
 r.button.onclick();assert.equal(r.modal.open,true);
 r.scope.awaitingNetworkSnapshot=false;
 r.syncLeaveConfirmation(r.scope.snapshot.round);
 assert.equal(r.modal.open,false);
 r.listeners.accept();assert.deepEqual(r.exits,[]);
 r.button.onclick();r.listeners.accept();assert.deepEqual(r.exits,[r.seat]);

 const offline=rig();offline.scope.awaitingNetworkSnapshot=true;offline.button.onclick();
 offline.listeners.accept();assert.deepEqual(offline.exits,[offline.seat]);
});

test('without a working modal only explicit native confirmation can leave the same active round',()=>{
 for(const mode of ['missing','throws']){
  for(const answer of ['accept','dismiss','unsupported','error','stale']){
   const r=rig();
   if(mode==='missing')delete r.modal.showModal;
   else r.modal.showModal=()=>{throw new Error('dialog unavailable');};
   if(answer!=='unsupported')r.scope.confirm=()=>{
    if(answer==='error')throw new Error('prompt unavailable');
    if(answer==='stale')r.scope.snapshot.round.number++;
    return answer==='accept'||answer==='stale';
   };
   r.button.onclick();
   assert.deepEqual(r.exits,answer==='accept'?[r.seat]:[],[mode,answer]);
   assert.deepEqual(r.focus,['dismiss','unsupported','error'].includes(answer)?[true]:[],[mode,answer]);
   r.listeners.accept();
   assert.equal(r.exits.length,answer==='accept'?1:0);
  }
 }
});
