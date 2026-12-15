import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const js=readFileSync(new URL('../public/client.js',import.meta.url),'utf8');

test('offline wins over prior game status; online alone never claims the stream returned',()=>{
 const navigator={onLine:true};
 const node={textContent:''};
 let resets=0,responseResets=0;
 const scope={navigator,resetLinkQuality(){resets++;},resetGameResponse(){responseResets++;},snapshot:null,arenaMotionPhase:frame=>frame?.round?.phase==='active',$:name=>{assert.equal(name,'status');return node;}};
 const api=runInNewContext(js.slice(js.indexOf("let gameStatusText="),js.indexOf('function paintLinkInterruption('))+
   '\n({state,noteBrowserOffline,markBrowserSnapshot,paintNetworkStatus,deviceControlsUnavailable})',scope);
 api.state('В сети');assert.equal(node.textContent,'В сети');
 assert.equal(api.deviceControlsUnavailable(),false);
 navigator.onLine=false;api.noteBrowserOffline();
 assert.equal(resets,1,'offline immediately abandons the previous lag advice');
 assert.equal(responseResets,1,'offline immediately retires old input timing');
 assert.equal(node.textContent,'Устройство без интернета');
 api.state('В сети');api.markBrowserSnapshot();
 assert.equal(node.textContent,'Устройство без интернета','a buffered frame cannot clear offline');
 navigator.onLine=true;api.paintNetworkStatus();
 assert.equal(node.textContent,'Проверяю связь…');
 assert.equal(api.deviceControlsUnavailable(),true);
 api.state('Нет связи');assert.equal(node.textContent,'Нет связи','confirmed failure is not masked');
 api.state('В сети');assert.equal(node.textContent,'Проверяю связь…');
 api.markBrowserSnapshot();assert.equal(node.textContent,'В сети');
 assert.equal(api.deviceControlsUnavailable(),false);
});

test('foregrounding only gates playable stale frames and does not touch an accepted final',()=>{
 const make=(phase,age)=> {
  const calls=[];
  const h={session:{mode:phase===null?'sandbox':'timed'},online:true,awaitingNetworkSnapshot:false,pendingFeedBaseline:null,
   playableFeedBaseline:()=>({tick:11}),
   snapshot:{round:phase===null?null:{phase}},latestAt:100,pose:{x:1},boostControl:{disabled:false},roundRu:{countdownOffline:'Ждём связи…'},
   overlay:text=>calls.push(text),recordTrainingFeedGap:()=>calls.push('recordTrainingFeedGap'),
   gameInputPageActive:()=>!h.awaitingNetworkSnapshot,
   performance:{now:()=>100+age}};
  for(const name of ['parkSnapshotMusic','clearGameInput','hideLiveGameCues','paintNetworkStatus','paintLinkInterruption','paintTrainingPowers',
   'parkTrainingLesson','paintWideChallenge','syncRoomActionButtons','closeLeaveConfirmation','queueArenaFrame','resetLinkQuality','resetGameResponse','retainSpectatorView'])h[name]=()=>calls.push(name);
  runInNewContext(js.slice(js.indexOf('const foregroundFreshnessMs='),js.indexOf("document.addEventListener('visibilitychange',()=>{resetLinkQuality")),h);
  return {h,calls};
 };
 for(const phase of ['active','countdown',null]){
  const {h,calls}=make(phase,300);
  h.resumeArenaView();
  assert.equal(h.awaitingNetworkSnapshot,true);assert.equal(h.boostControl.disabled,true);assert.equal(h.pendingFeedBaseline.tick,11);
  assert.equal(h.pose,null);assert.ok(calls.includes('paintLinkInterruption'));
  assert.equal(calls.includes('Ждём связи…'),phase==='countdown');
  assert.equal(calls.includes('retainSpectatorView'),phase!=='countdown');
  h.resumeArenaView();assert.equal(calls.filter(name=>name==='clearGameInput').length,1);
  assert.equal(calls.filter(name=>name==='hideLiveGameCues').length,1);
  assert.equal(calls.filter(name=>name==='resetLinkQuality').length,1);
  assert.equal(calls.filter(name=>name==='resetGameResponse').length,1);
 }
 for(const [phase,age] of [['active',299],['finished',1000],['waiting',1000],['settling',1000]]){
  const {h,calls}=make(phase,age);h.resumeArenaView();
  assert.equal(h.awaitingNetworkSnapshot,false);assert.equal(h.boostControl.disabled,false);
  assert.deepEqual(calls,['queueArenaFrame']);
 }
 const {h,calls}=make('active',0);
 h.waitForPlayableFrame(699,600,true);
 assert.equal(h.awaitingNetworkSnapshot,false);
 h.waitForPlayableFrame(700,600,true);
 assert.equal(h.awaitingNetworkSnapshot,true);
 h.waitForPlayableFrame(750,600,true);
 assert.equal(calls.filter(name=>name==='clearGameInput').length,1);
 assert.equal(calls.filter(name=>name==='recordTrainingFeedGap').length,1);
 assert.equal(calls.filter(name=>name==='parkSnapshotMusic').length,1);
 assert.equal(calls.filter(name=>name==='closeLeaveConfirmation').length,1);
 assert.ok(!calls.includes('queueArenaFrame'),'the current animation frame parks itself');
 assert.match(js,/if\(arenaMotionPhase\(snapshot\)\)waitForPlayableFrame\(now,visibleFeedSilenceMs,true\)/);
});

test('same-tick buffered frames do not prove recovery but forward finalization does',()=>{
 const a=js.indexOf('const feedPhaseRank='),b=js.indexOf('const deviceControlsUnavailable');
 const api=runInNewContext(js.slice(a,b)+'\n({playableFeedBaseline,feedFrameAdvances});');
 const frame=(tick,phase,number=4)=>({tick,round:{phase,number}});
 const basis=api.playableFeedBaseline(frame(100,'active'));
 assert.equal(api.feedFrameAdvances(basis,frame(100,'active')),false);
 assert.equal(api.feedFrameAdvances(basis,frame(99,'active')),false);
 assert.equal(api.feedFrameAdvances(basis,frame(101,'countdown')),false);
 assert.equal(api.feedFrameAdvances(basis,frame(101,'active',3)),false);
 assert.equal(api.feedFrameAdvances(basis,frame(100,'finished')),true);
 assert.equal(api.feedFrameAdvances(basis,frame(100,'countdown',5)),true);
 assert.equal(api.feedFrameAdvances(basis,frame(101,'active')),true);
 const arena=api.playableFeedBaseline({tick:9});
 assert.equal(api.feedFrameAdvances(arena,{tick:9}),false);
 assert.equal(api.feedFrameAdvances(arena,{tick:10}),true);
 assert.equal(api.feedFrameAdvances(null,{tick:9}),true);
 assert.ok(js.indexOf('feedFrameAdvances(pendingFeedBaseline,obj)')<js.indexOf('const sample=setFrame(obj,restored,markAccepted)'));
});


test('offline only waits for real advancement in playable views, not an already accepted final',()=>{
 const navigator={onLine:false},node={textContent:''};
 const frame=(tick,phase='active')=>({tick,round:{phase,number:4}});
 const h={navigator,resetLinkQuality(){},resetGameResponse(){},snapshot:frame(10),arenaMotionPhase:f=>f?.round?.phase==='active',$:()=>node};
 const api=runInNewContext(js.slice(js.indexOf("let gameStatusText="),js.indexOf('function paintLinkInterruption('))+
  '\n({noteBrowserOffline,markBrowserSnapshot,check:f=>feedFrameAdvances(pendingFeedBaseline,f),deviceControlsUnavailable})',h);
 api.noteBrowserOffline();
 assert.equal(api.check(frame(10)),false);
 assert.equal(api.check(frame(11)),true);
 api.markBrowserSnapshot(frame(11)); // Deliberately still offline.
 assert.equal(api.deviceControlsUnavailable(),true);
 assert.equal(api.check(frame(11)),false);
 assert.equal(api.check(frame(11,'finished')),true);
 navigator.onLine=true;
 assert.equal(api.check(frame(11)),false);
 assert.equal(api.check(frame(12)),true);
 api.markBrowserSnapshot(frame(12));
 assert.equal(api.deviceControlsUnavailable(),false);
 navigator.onLine=false;h.snapshot=frame(13,'finished');api.noteBrowserOffline();
 assert.equal(api.check(h.snapshot),true,'immutable final can remain readable after return');
});
