import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {skinFor} from '../public/skins.js';
import {collectImpacts} from '../public/visual.js';

const client=await readFile(new URL('../public/client.js',import.meta.url),'utf8');
const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
const fragment=(start,end)=>client.slice(client.indexOf(start),client.indexOf(end));

function node(){
 const classes=new Set();
 return {get lastElementChild(){return this.children.at(-1);},get firstElementChild(){return this.children[0];},
  remove(){const parent=this.parent;if(parent)parent.children.splice(parent.children.indexOf(this),1);},scrollTop:0,hidden:false,disabled:false,textContent:'',dataset:{},children:[],
  classList:{contains:c=>classes.has(c),toggle(c,on){if(on)classes.add(c);else classes.delete(c);}},
  replaceChildren(...children){this.children=[];this.append(...children);},append(...children){for(const child of children){child.parent=this;this.children.push(child);}}};
}
function hud(quick=false){
 const nodes=new Map();
 const $=id=>{if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);};
 const scope={$,motion:{},gameInputPageActive:()=>scope.navigator.onLine!==false,practiceBestNote:null,noteRespawnSnapshot(){},navigator:{onLine:true},syncLeaveConfirmation(){},syncRoomRefreshOffer(){},document:{createElement:node},skinFor,
  session:{id:'me',quick},snapshot:null,online:true,paintedRound:'',roundUiKey:'',
  pose:null,roundAnnouncement:$('round-announcement'),announcedFinal:null,announcedDeadline:null,getComputedStyle:()=>({getPropertyValue:()=> '1'}),trackedPointer:null,boosting:false,angle:0,sendControl(){},clearGameInput(){}};
 const api=runInNewContext(
  fragment('function setRoomActionCue(', 'function resetRoomActions(')+
  fragment('let spectatorFinalFocus=', 'function state(')+
  fragment('const roundRu=', 'function drawOwn(')+'\n({paintHud,paintRound})',scope);
 return {$,scope,...api};
}
const own={id:'me',nick:'Me',alive:true,score:7,heading:0,skin:'nebula'};
const round=phase=>({phase,number:1,host:'me',leftMs:4000,ranking:[]});

test('the merged client has exactly one matching element for every static DOM reference',()=>{
 const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
 for(const [,id] of client.matchAll(/\$\('([^']+)'\)/g)){
  assert.equal(ids.filter(found=>found===id).length,1,id);
 }
});

test('a pending final locks controls, hides results, and retains the verified skin label',()=>{
 const x=hud();
 x.scope.snapshot={players:[{...own}],round:round('active')};x.paintHud();
 assert.equal(x.$('round-bar').classList.contains('closing'),true);
 assert.equal(x.$('boost').disabled,false);
 x.scope.snapshot.round=round('settling');x.paintHud();
 assert.equal(x.$('round-clock').textContent,'Сохранение');
 assert.equal(x.$('round-bar').classList.contains('closing'),false);
 assert.equal(x.$('boost').disabled,true);
 assert.equal(x.$('round-start').hidden,true);
 assert.equal(x.$('respawn').hidden,true);
 assert.equal(x.$('round-results').hidden,true);
 assert.equal(x.$('result-eyebrow').hidden,true);
 assert.equal(x.$('overlay-text').textContent,'Сохраняем результат…');
 assert.equal(x.$('player-skin').hidden,false);
 assert.equal(x.$('player-skin').textContent,'Облик: Туманность');
 x.scope.snapshot.players[0].skin='forged';x.paintHud();
 assert.equal(x.$('player-skin').hidden,true);
 assert.equal(x.$('player-skin').textContent,'');
});

test('a completed quick match offers matchmaking while a normal host can start the next round',()=>{
 for(const quick of [true,false]){
  const x=hud(quick);
  x.scope.snapshot={players:[{...own}],round:{...round('finished'),ranking:[{...own,rank:1}]}};
  x.paintHud();
  assert.equal(x.$('round-start').hidden,false);
  assert.equal(x.$('round-start').textContent,quick?'Найти новый матч':'Ещё раунд');
  assert.equal(x.$('round-results').children.length,1);
  assert.equal(x.$('result-eyebrow').hidden,false);
  assert.equal(x.$('boost').disabled,true);
  x.scope.snapshot.round=round('waiting');x.paintHud();
  assert.equal(x.$('round-start').hidden,quick);
  assert.equal(x.$('round-results').hidden,true);
  assert.equal(x.$('result-eyebrow').hidden,true);
 }
});

test('snapshot timing uses simulation ticks and clears stale interpolation after a repeated tick or stall',()=>{
 let now=1000,resets=0;
 const frames=[];
 const scope={$:()=>null,frames,session:{id:'me'},document:{hidden:false},gameInputPageActive:()=>true,online:true,performance:{now:()=>now},collectImpacts,paintTrainingLesson(){},foodBursts:[],collectFoodBursts:()=>[],
  priorAlive:new Map(),impactRound:'',impacts:[],lastAck:0,inputSent:new Map(),
  responseMs:null,displayedAt:0,foodLayer:null,foodAt:null,snapshot:null,queueArenaFrame(){},wideMapHelp:null,drawTrainingMapPickups:null,endlessMapHelp:null,drawEndlessMapPickups:null,
  peerTimeline:{reset(){resets++;},observe(){}}};
 const setFrame=runInNewContext(fragment('function wideTraining(', 'const lessonEntry=')+fragment('function sameFoodLayer(', 'function updateFps(')+'\nsetFrame',scope);
 const frame=tick=>({tick,players:[{...own}],food:[],round:round('active')});
 setFrame(frame(10));now=1030;setFrame(frame(11));
 assert.equal(frames.length,2);
 assert.ok(frames[1].at>1030&&frames[1].at<1040,'small packet jitter is corrected using the 40ms simulation tick');
 now=1060;setFrame(frame(11));
 assert.equal(frames.length,1);assert.equal(frames[0].at,1060);assert.equal(resets,1);
 now=1400;setFrame(frame(12));
 assert.equal(frames.length,1);assert.equal(frames[0].at,1400);assert.equal(resets,2);
});

test('the score panel always shows the actual seat above every current peer, with tie-aware live place',()=>{
 const source=fragment('function scoreboardRows(', 'function paintHud(');
 const board=runInNewContext(source+'\nscoreboardRows');
 const sample=[10,10,9,8,7,6,6,5].map((score,i)=>({id:'s'+i,nick:i===0?'Ты':'Peer'+i,score}));
 const texts=(id,place=true)=>JSON.parse(JSON.stringify(board(sample,id,place)));
 const last=texts('s7');
 assert.deepEqual(last[0],{own:true,text:'Ты: 5 · №8'});
 assert.deepEqual(last.slice(1).map(p=>p.text),['Ты: 10','Peer1: 10','Peer2: 9','Peer3: 8','Peer4: 7','Peer5: 6','Peer6: 6']);
 assert.equal(texts('s6')[0].text,'Ты: 6 · №6');
 assert.equal(texts('s1')[0].text,'Ты: 10 · №1');
 assert.equal(texts('s7',false)[0].text,'Ты: 5');
 assert.equal(texts('missing').some(row=>row.own),false);
});


test('queued seats do not claim a score, place, or slot among active leaders',()=>{
 const board=runInNewContext(fragment('function scoreboardRows(', 'function paintHud(')+'\nscoreboardRows');
 const old=[{id:'playing',nick:'Playing',score:4},{id:'queued',nick:'Queued',score:0}];
 assert.deepEqual(JSON.parse(JSON.stringify(board(old,'playing',true,['queued']))),
  [{own:true,text:'Ты: 4 · №1'}]);
 assert.deepEqual(JSON.parse(JSON.stringify(board(old,'queued',true,['queued']))),
  [{own:false,text:'Playing: 4'}]);
 assert.equal(old.length,2);
});

test('food layer compares the positions and optional colors it draws, without string keys',()=>{
 const same=runInNewContext(fragment('function sameFoodLayer(', 'function setFrame(')+'\nsameFoodLayer');
 const base={food:[[11,20],[39,44]],tints:[1,0]};
 assert.equal(same(null,[],null),false);
 assert.equal(same(base,[[11,20],[39,44]],[1,0]),true);
 assert.equal(same(base,[[11,20],[39,45]],[1,0]),false);
 assert.equal(same(base,[[39,44],[11,20]],[0,1]),false);
 assert.equal(same(base,[[11,20],[39,44]],[1,2]),false);
 assert.equal(same(base,[[11,20],[39,44]],null),false);
 assert.equal(same({food:[],tints:null},[],null),true);
 assert.equal(same(base,[[11,20]],[1]),false);
});

test('live chase uses the nearest better human score, ignores waiting seats, and handles ties',()=>{
 const tip=runInNewContext(fragment('function liveMatchChase(', 'function paintHud(')+'\nliveMatchChase');
 const own={id:'me',score:4,alive:true};
 const p=(id,score,rest={})=>({id,score,...rest});
 assert.equal(tip([own,p('ahead',9),p('next',6),p('queued',5),p('bot',5,{bot:true})],own,['queued']),'До обгона: 3 ед.');
 assert.equal(tip([own,p('also',4),p('next',5),p('top',9)],own,[]),'До обгона: 2 ед.');
 assert.equal(tip([own,p('next',5)],own,[],true),'До обгона: 2 оч.');
 assert.equal(tip([own,p('also',4)],own,[]),'Делишь лидерство на табло');
 assert.equal(tip([{...own,score:0},p('impossible',Number.MAX_SAFE_INTEGER)],{...own,score:0},[]),'');
 assert.equal(tip([own,p('behind',3)],own,[]),'Лидер на табло');
 assert.equal(tip([own,p('behind',3)],{...own,alive:false},[]),'');
 assert.equal(tip([own,p('waiting',3)],own,['waiting']),'');
 assert.equal(tip([own],own,[]),'');
});

test('scoreboard changes only tail slots when real roster size changes and keeps scroll',()=>{
 const x=hud(),list=x.$('scores');
 const peer=n=>({id:'s'+n,nick:'Peer'+n,score:n});
 x.scope.snapshot={players:[own,peer(1),peer(2)],round:round('waiting')};
 x.paintHud();
 const existing=[...list.children];
 list.scrollTop=18;
 x.scope.snapshot.players.push(peer(3),peer(4));
 x.paintHud();
 assert.equal(list.children.length,5);
 assert.equal(list.children[0],existing[0]);
 assert.equal(list.children[2],existing[2]);
 assert.equal(list.scrollTop,18);
 x.scope.snapshot.players.splice(2);
 x.paintHud();
 assert.equal(list.children.length,2);
 assert.equal(list.children[0],existing[0]);
 assert.equal(list.children[1],existing[1]);
 assert.equal(list.scrollTop,18);
});

test('a packet burst paints only the newest food and hides background redraws until render',()=>{
 const paints=[],scope={foodLayer:{g:{}},foodAt:null,foodDeferred:false,document:{hidden:false},quickPageParked:false,
  session:{wide:true},wideTraining:s=>s.wide,worldW:1024,worldH:704,
  drawFood(g,food,w,h,tints){paints.push({food,w,h,tints});}};
 const {mark,sync}=runInNewContext(fragment('function sameFoodLayer(', 'function setFrame(')+
  fragment('function snapshotFoodTints(', 'let frameTimingContext=')+
  '\n({mark:markFoodLayerForPaint,sync:syncFoodLayer})',scope);
 const frame=(x,color=1)=>({food:[[x,20]],foodTints:[color]});
 for(let i=0;i<8;i++)assert.equal(mark(frame(i),true),true);
 assert.equal(paints.length,0);
 sync(frame(7));
 assert.deepEqual(paints,[{food:[[7,20]],w:1024,h:704,tints:[1]}]);
 assert.equal(mark(frame(7),false),false,'identical waiting frame stays idle');
 assert.equal(mark(frame(7,2),false),true,'tint-only change wakes an idle arena');
 sync(frame(7,2));
 assert.deepEqual(paints.at(-1),{food:[[7,20]],w:1024,h:704,tints:[2]});
 scope.document.hidden=true;
 mark(frame(8),false);mark(frame(9),false);
 assert.equal(paints.length,2);
 scope.document.hidden=false;sync(frame(9));
 assert.equal(paints.length,3);
 assert.deepEqual(paints.at(-1).food,[[9,20]]);
});

test('movement does not rebuild scoreboard content, but score, roster and phase changes do',()=>{
 const update=runInNewContext(fragment('const scoreboardContent=', 'function paintHud(')+'\nupdateScoreboardContent');
 const panel={},me={id:'me',nick:'Me',score:4},their={id:'rival',nick:'Rival',score:5};
 const sample=[me,their];
 assert.equal(update(panel,sample,'me',true,true,[]),true);
 assert.equal(update(panel,[{...me,x:50,y:9,body:[[1,2]]},{...their,x:90,bot:false}],'me',true,true),false);
 assert.equal(update(panel,[me,{...their,score:6}],'me',true,true),true);
 assert.equal(update(panel,[me,{...their,score:6}],'me',true,false),true);
 assert.equal(update(panel,[me,{...their,score:6}],'me',true,false,['rival']),true);
 assert.equal(update(panel,[me,{...their,score:6}],'me',true,false,['rival']),false);
 assert.equal(update(panel,[me,{...their,score:6}],'me',false,false,['rival']),true);
 assert.equal(update(panel,[me,{...their,score:6}],'rival',false,false,['rival']),true);
 assert.equal(update(panel,[{...their,score:6},me],'rival',false,false,['rival']),true);
});
