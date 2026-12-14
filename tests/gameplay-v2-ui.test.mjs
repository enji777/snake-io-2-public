import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {gameplayFeed,gameplayBoost,gameplayPowers,gameplayPowerStates,gameplayZoom,cameraView} from '../online/public/motion.js';

test('v2 feed is bounded, de-duplicates and distinguishes players with the same name',()=>{
 const entry={tick:205,victim:'Имя',victimId:'p1',killer:'Друг',cause:'snake'};
 const frame={rules:'v2',tick:208,feed:[{...entry,tick:108},{...entry,tick:209},entry,entry,{...entry,victimId:'p2'}]};
 assert.deepEqual(gameplayFeed(frame),[
  {key:'205:p1',text:'Друг → Имя'},
  {key:'205:p2',text:'Друг → Имя'}
 ]);
 assert.deepEqual(gameplayFeed({...frame,round:{phase:'finished'}}),[]);
 assert.deepEqual(gameplayFeed({...frame,rules:'v1'}),[]);
 assert.equal(gameplayFeed({...frame,feed:Array.from({length:6},(_,i)=>({...entry,tick:200+i}))}).length,4);
});
test('v2 boost needs mass unless speed is active; old frames retain manual boost',()=>{
 const v2={rules:'v2'};
 assert.equal(gameplayBoost(v2,{score:0},true),false);
 assert.equal(gameplayBoost(v2,{score:1},true),true);
 assert.equal(gameplayBoost(v2,{score:0,speedMs:1},false),true);
 assert.equal(gameplayBoost({}, {score:0},true),true);
});
test('show only live server power timers with Russian labels',()=>{
 const p={alive:true,magnetMs:3800,speedMs:1050,doubleMs:5200};
 assert.deepEqual(gameplayPowers({rules:'v2'},p),['Магнит 4 с','Скорость 2 с','Еда ×2 6 с']);
 assert.deepEqual(gameplayPowers({rules:'v2'},{...p,alive:false}),[]);
 assert.deepEqual(gameplayPowers({},p),[]);
});
test('arena camera zoom follows growth smoothly and preserves bounds and legacy view',()=>{
 const world={width:1024,height:704},player={x:22,y:701},viewport={width:390,height:490,portrait:true};
 const start=cameraView(world,viewport,player,null,0,gameplayZoom(12));
 const grown=cameraView(world,viewport,player,null,0,gameplayZoom(156));
 const eased=cameraView(world,viewport,player,start,16,gameplayZoom(156));
 assert.equal(gameplayZoom(12),1);
 assert.equal(gameplayZoom(156),.8);
 assert.ok(eased.width>start.width&&eased.width<grown.width);
 assert.ok(grown.x>=0&&grown.y>=0&&grown.height+grown.y<=world.height+1e-8);
 assert.equal(cameraView(world,viewport,player).width,465);
});


test('power chips use only current live authoritative timers and stable icon identities',()=>{
 const frame={rules:'v2',round:{phase:'active'}};
 const p={alive:true,magnetMs:1,speedMs:3000,doubleMs:1001};
 assert.deepEqual(gameplayPowerStates(frame,p),[
  {kind:'magnet',label:'Магнит',icon:'∪',seconds:1},
  {kind:'speed',label:'Скорость',icon:'⚡',seconds:3},
  {kind:'double',label:'Еда ×2',icon:'×2',seconds:2}
 ]);
 for(const phase of ['waiting','countdown','finished','settling'])assert.deepEqual(gameplayPowerStates({...frame,round:{phase}},p),[]);
 assert.deepEqual(gameplayPowerStates(frame,{alive:true,magnetMs:-5,speedMs:'1',doubleMs:0}),[]);
 assert.deepEqual(gameplayPowerStates(frame,{...p,alive:false}),[]);
});

test('v2 live feed hides during disconnection and only fresh events are announced after recovery',()=>{
 const source=readFileSync(new URL('../online/public/client.js',import.meta.url),'utf8');
 const start=source.indexOf('let lastGameplayAnnouncement'),end=source.indexOf('// Available only',start);
 const announcements=[],list={hidden:true,children:[],replaceChildren(...nodes){this.children=nodes;}};
 const announcement={get textContent(){return announcements.at(-1)??'';},
  set textContent(value){announcements.push(value);}};
 const scope={online:true,gameInputPageActive:()=>true,
  document:{hidden:false,createElement:()=>({})},motion:{gameplayFeed},
  $:id=>id==='gameplay-feed'?list:announcement};
 const hooks=runInNewContext(source.slice(start,end)+'\n({paintGameplayFeed,hideGameplayFeed:typeof hideGameplayFeed==="function"?hideGameplayFeed:()=>{}})',scope);
 const event=(tick,victim)=>({rules:'v2',tick,feed:[{tick,victim,cause:'wall'}]});
 hooks.paintGameplayFeed(event(1,'Первый'),1000);
 assert.equal(list.hidden,false);
 assert.equal(announcement.textContent,'Первый · удар о стену');
 scope.gameInputPageActive=()=>false;
 hooks.hideGameplayFeed();
 hooks.paintGameplayFeed(event(2,'Буфер'),2500);
 assert.equal(list.hidden,true);
 assert.equal(announcement.textContent,'');
 assert.equal(announcements.some(text=>text.startsWith('Буфер')),false);
 scope.gameInputPageActive=()=>true;
 hooks.paintGameplayFeed(event(1,'Первый'),3000);
 assert.equal(list.hidden,false);
 assert.deepEqual(list.children.map(x=>x.textContent),['Первый · удар о стену']);
 assert.equal(announcement.textContent,'');
 hooks.paintGameplayFeed(event(3,'Новый'),4500);
 assert.equal(announcement.textContent,'Новый · удар о стену');
 hooks.paintGameplayFeed(null,5000);
 assert.equal(list.hidden,true);
 assert.equal(list.children.length,0);
 assert.equal(announcement.textContent,'');
});
