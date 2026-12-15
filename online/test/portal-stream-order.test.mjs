import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const js=readFileSync(new URL('../public/client.js',import.meta.url),'utf8');
function slice(start,end){
 const a=js.indexOf(start),b=js.indexOf(end,a+start.length);
 assert.ok(a>=0&&b>a);
 return js.slice(a,b);
}
function bridge({initialSerial=1,wide=true}={}){
 const scope={
  session:{id:'local',training:wide,wideTraining:wide},s:{id:'local'},watchSeen:0,states:[],controls:0,now:100,
  performance:{now(){return scope.now;}},document:{hidden:false},wideTraining(s){return s.training&&s.wideTraining;},
  online:true,angle:0,authoritativeAim:(_,fallback)=>fallback,snapshot:null,latestAt:0,retryCount:2,recoveringAt:70,pose:{x:4},view:{x:4},frames:[],peerTimeline:{reset(){},observe(){}},
  foodBursts:[],collectFoodBursts(){return [];},priorAlive:new Map(),impactRound:'',impacts:[],collectImpacts(){return {next:new Map(),impacts:[]};},
  paintTrainingLesson(){},paintTrainingPowers(){},lastAck:0,inputSent:new Map(),responseMs:null,displayedAt:0,
  foodLayer:null,foodAt:null,queueArenaFrame(){},watch:{seen(){scope.watchSeen++;}},state(s){scope.states.push(s);},markBrowserSnapshot(){},awaitingNetworkSnapshot:false,pendingFeedBaseline:null,feedFrameAdvances:()=>true,syncRoomActionButtons(){},
  $:id=>id.startsWith('wide-challenge-')?null:{textContent:''},syncStartProblem(){},
  observeQuickWait(){},recordTrainingWire(){},paintHud(){},linkHint:false,sendControl(){scope.controls++;},
  restoredClock:0,paintLinkInterruption(){scope.restoredClock++;},
 };
 const state=runInNewContext(
  slice('let portalRound=null','function paintPortalJump(')+
  slice('function setFrame(','function updateFps(')+
  (js.includes('  const markAccepted=')?slice('  let idleFeedTimer=', '  let pendingProof='):'')+
  `
  function handle(obj){
    let audioFrame=null,audioRestored=false,linkAck=null;
    for(const event of ['snapshot']){
      ${slice("if(event==='snapshot'){","\n      }\n      if(audioFrame")}
    }
    return {online,retryCount,recoveringAt,audioRestore:audioRestored,tracked:portalSerial,notice:portalArrival,snapshotTick:snapshot?.tick};
  }
  ({handle, clearPortalVisual});`,scope);
 const send=(serial,tick,alive=true)=>state.handle({tick,round:{number:4,phase:'active'},food:[],players:[{id:'local',alive,portalSerial:serial,x:560,y:430}]});
 send(initialSerial,11);
 state.clearPortalVisual();
 scope.watchSeen=0;scope.states.length=0;scope.controls=0;scope.online=false;scope.retryCount=2;scope.recoveringAt=70;
 return {scope,send};
}

test('rejected portal serial cannot acknowledge stream liveness or consume the restored marker',()=>{
 const {scope,send}=bridge();
 const stale=send(0,10);
 assert.equal(stale.snapshotTick,11);
 assert.equal(stale.online,false);
 assert.equal(stale.retryCount,2);
 assert.equal(stale.recoveringAt,70);
 assert.equal(scope.watchSeen,0);
 assert.deepEqual(scope.states,[]);
 assert.equal(scope.restoredClock,0);
 // Repeated rejected frames cannot keep the replacement stream alive.
 for(const tick of [12,13,14]){
  const rejected=send(0,tick);
  assert.equal(rejected.snapshotTick,11);
  assert.equal(rejected.online,false);
  assert.equal(rejected.recoveringAt,70);
 }
 assert.equal(scope.watchSeen,0);
 const accepted=send(2,20);
 assert.equal(accepted.online,true);
 assert.equal(accepted.tracked,2);
 assert.equal(accepted.snapshotTick,20);
 assert.equal(accepted.audioRestore,true);
 assert.equal(accepted.notice,null);
 assert.equal(scope.watchSeen,1);
 assert.deepEqual(scope.states,['В сети']);
 assert.equal(scope.restoredClock,1);
 assert.equal(scope.controls,1);
 scope.now=120;
 const live=send(3,21);
 assert.equal(live.notice?.at,120);
 assert.equal(live.audioRestore,false);
 assert.equal(scope.restoredClock,1);
});

test('first accepted ordinary snapshot retains existing restoration semantics',()=>{
 const {scope,send}=bridge({wide:false,initialSerial:0});
 const accepted=send(0,20);
 assert.equal(accepted.online,true);
 assert.equal(accepted.snapshotTick,20);
 assert.equal(accepted.audioRestore,true);
 assert.equal(scope.watchSeen,1);
 assert.deepEqual(scope.states,['В сети']);
 assert.equal(scope.restoredClock,1);
 assert.equal(scope.controls,1);
});

test('restoring the stream as a defeated seat does not send controls',()=>{
 const {scope,send}=bridge({wide:false,initialSerial:0});
 assert.equal(send(0,20,false).online,true);
 assert.equal(scope.watchSeen,1);
 assert.equal(scope.controls,0);
});
