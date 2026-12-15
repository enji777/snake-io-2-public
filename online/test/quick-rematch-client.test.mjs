import {requestTimeoutSignal} from '../public/recovery.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {setImmediate as turn} from 'node:timers/promises';

const js=await readFile(new URL('../public/client.js',import.meta.url),'utf8');
const range=(left,right)=>js.slice(js.indexOf(left),js.indexOf(right));
const proof=(status=200,body={ok:true},mime='application/json')=>({
 status,headers:{get:()=>mime},json:async()=>body
});
const hint='Выход из прошлого матча не подтверждён. Новый поиск не начат.';
function fixture({respond=async()=>proof(),phase='finished',quick=true}={}){
 const seat={quick,id:'seat'},history=[],notes=[],qings=[],requests=[];
 const leave={disabled:false},document={hidden:false};
 const scope={
  session:seat,online:true,snapshot:{round:{phase}},document,$:id=>{if(id==='room-refresh-client')return null;assert.equal(id,'leave');return leave;},
  quickPageParked:false,quickTrainingFlight:null,quickRematchFlight:null,AbortSignal,requestTimeoutSignal,
  navigator:{onLine:true},gameInputPageActive:()=>!document.hidden&&!scope.quickPageParked&&scope.navigator.onLine,
  endpoint:(who,verb)=>{assert.equal(who,seat);assert.equal(verb,'leave');return '/old/leave';},
  auth:()=>({authorization:'synthetic-fixture'}),state:note=>notes.push(note),
  async fetch(url,options){
   requests.push(url);assert.equal(options.method,'POST');assert.equal(options.redirect,'error');
   return respond();
  },
  returnToLobby(note){history.push(note);scope.session=null;},
  joinRoom(mode){qings.push(mode);}
 };
 const fn=runInNewContext(
  range('function cancelQuickContinuation()', 'function confirmedSoloQuick(')+
  range('async function quickRecoveryCanContinue(', 'const inputSent=')+
  range('async function requeueFinishedQuick(', "$('round-start').onclick=")+
  '\n({requeueFinishedQuick,quickRecoveryCanContinue,cancelQuickContinuation})',scope);
 return {scope,seat,leave,requests,notes,qings,history,document,
  start:()=>fn.requeueFinishedQuick(seat),retireFollowUp:fn.cancelQuickContinuation,
  canResume:()=>fn.quickRecoveryCanContinue(seat,()=>scope.session===seat)};
}

test('ambiguous leave answers retain the final seat and never start another search',async()=>{
 for(const respond of [
  async()=>{throw Error('offline');},
  async()=>proof(200,{ok:true},'text/html'),
  async()=>proof(200,{ok:false}),
  async()=>proof(204),
  async()=>proof(200,{ok:1}),
  async()=>proof(401,{error:'session_unavailable'}),
  async()=>proof(401,{error:'staging_access_required'}),
  async()=>proof(404,{error:'room_not_found'}),
  async()=>proof(502)
 ]){
  const q=fixture({respond});await q.start();
  assert.equal(q.scope.session,q.seat);
  assert.equal(q.leave.disabled,false);
  assert.deepEqual(q.qings,[]);assert.deepEqual(q.history,[]);assert.deepEqual(q.notes,[hint]);
 }
});

test('one finished leave flight gates simultaneous requests and holds an early old-stream retry',async()=>{
 const pending=Promise.withResolvers();const q=fixture({respond:()=>pending.promise});
 const now=q.start();
 let continued=false;const retry=q.canResume().then(value=>{continued=true;return value;});
 await q.start();await turn();
 assert.deepEqual(q.requests,['/old/leave']);assert.deepEqual(q.qings,[]);
 assert.equal(continued,false);assert.equal(q.leave.disabled,true);
 pending.resolve(proof());
 await now;assert.equal(await retry,false);
 assert.equal(q.scope.session,null);assert.deepEqual(q.qings,['quick']);
 assert.deepEqual(q.history,['']);assert.equal(q.leave.disabled,false);
});

test('hidden or stale finished response does not trigger a late admission',async()=>{
 for(const ending of [
  q=>{q.document.hidden=true;},q=>{q.scope.quickPageParked=true;},
  q=>{q.scope.session={id:'new-seat',quick:true};}
 ]){
  const pending=Promise.withResolvers();const q=fixture({respond:()=>pending.promise});
  const now=q.start();ending(q);pending.resolve(proof());await now;
  assert.deepEqual(q.qings,[]);assert.equal(q.leave.disabled,false);
 }
 for(const q of [fixture({phase:'active'}),fixture({quick:false})]){
  await q.start();assert.deepEqual(q.requests,[]);
 }
});

test('terminal old-stream handling also waits for an in-flight result-seat release',()=>{
 assert.match(js,/if\(reason\)\{\s+if\(quickRematchFlight\?\.seat===s&&!await quickRecoveryCanContinue\(s,current\)\)return;/);
});

test('a completed old leave after foregrounding is reconciled without a replacement search',async()=>{
 const pending=Promise.withResolvers(),q=fixture({respond:()=>pending.promise});
 const now=q.start();
 q.scope.quickPageParked=true;q.retireFollowUp();q.scope.quickPageParked=false;
 pending.resolve(proof());await now;
 assert.equal(q.scope.session,null);
 assert.deepEqual(q.requests,['/old/leave']);
 assert.deepEqual(q.qings,[]);
 assert.deepEqual(q.history,['Предыдущий матч закрыт. Новый поиск можно начать из меню.']);
 assert.equal(q.leave.disabled,false);
});
