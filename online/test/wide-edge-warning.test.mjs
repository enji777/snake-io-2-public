import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
import {trainingEdge} from '../public/visual.js';

const edge=(x,y,prior=null)=>trainingEdge({alive:true,x,y},1536,1056,prior);

test('wide warning names all four sides, enters within 105 and leaves from 135',()=>{
 assert.equal(edge(105,500),'left');
 assert.equal(edge(105.01,500),null);
 assert.equal(edge(1432,500),'right');
 assert.equal(edge(768,80),'top');
 assert.equal(edge(768,980),'bottom');
 assert.equal(edge(134.9,500,'left'),'left');
 assert.equal(edge(135,500,'left'),null);
 assert.equal(edge(768,528),null);
});

test('corner deadband keeps the last side stable until another is clearly closer',()=>{
 assert.equal(edge(100,100),'left');
 assert.equal(edge(96,100,'top'),'top');
 assert.equal(edge(92,108,'top'),'top');
 assert.equal(edge(92,108.1,'top'),'left');
 assert.equal(edge(135,119.5,'left'),'top');
 assert.equal(edge(700,500,'left'),null);
});

test('invalid or dead heads and unknown prior edges do not leak stale guidance',()=>{
 for(const own of [null,{alive:false,x:8,y:100},{alive:true,x:-2,y:100},
  {alive:true,x:NaN,y:100},{alive:true,x:100,y:1057},{alive:true,x:'10',y:100}]){
  assert.equal(trainingEdge(own,1536,1056,'top'),null);
 }
 assert.equal(edge(42,500,'__proto__'),'left');
 assert.equal(trainingEdge({alive:true,x:0,y:0},0,0),null);
});

const source=readFileSync(new URL('../public/client.js',import.meta.url),'utf8');
const defs=source.slice(source.indexOf('let spawnShieldHud=null'),source.indexOf('// Portal movement'));
const own={alive:true,x:80,y:500};
const active={round:{phase:'active'}};

function uiHarness(renderer=trainingEdge){
 const created=[],magnet=[],shield=[];
 const context={trainingEdge:renderer,worldW:1536,worldH:1056,online:true,
   session:{training:true,wideTraining:true},document:{hidden:false},preferences:{minimap:'auto'},wideMapHelp:{hidden:true},endlessMapHelp:{hidden:true},drawEndlessMapPickups:()=>{},
   wideTraining:s=>s?.training===true&&s?.wideTraining===true,drawTrainingMapPickups:true,
   createPowerHud(id,role){const hud={id,role,dataset:{},hidden:true};created.push(hud);return hud;},
   powersHud:{prepend(hud){hud.preferred=true;}},
   paintMagnet(...args){magnet.push(args);},paintBodyShield(...args){shield.push(args);}
 };
 context.gameInputPageActive=()=>!context.document.hidden&&!context.awaiting;
 runInNewContext(defs,context);
 return {context,created,magnet,shield};
}

test('the real snapshot UI reuses a noninteractive status and hides on leaving danger or training',()=>{
 const {context:c,created,magnet,shield}=uiHarness();
 c.paintTrainingPowers(active,own);
 assert.equal(created.length,1);
 const warning=created[0];assert.equal(warning.id,'training-edge-warning');
 assert.equal(warning.role,'status');assert.equal(warning.preferred,true);
 assert.equal(warning.textContent,'Граница рядом: слева');assert.equal(warning.hidden,false);
 c.paintTrainingPowers(active,{...own,x:140});assert.equal(warning.hidden,true);
 c.paintTrainingPowers(active,{...own,x:1430});assert.equal(warning.hidden,true);
 c.paintTrainingPowers(active,{...own,x:1450});assert.equal(warning.dataset.edge,'right');
 assert.equal(warning.textContent,'Граница рядом: справа');assert.equal(warning.hidden,false);
 c.session={training:true};c.paintTrainingPowers(active,own);
 assert.equal(warning.textContent,'Граница рядом: слева');assert.equal(warning.hidden,false);
 assert.deepEqual(magnet.at(-1),[null,null]);assert.deepEqual(shield.at(-1),[null,null]);
 c.session={training:false};c.paintTrainingPowers(active,own);assert.equal(warning.hidden,true);
 assert.equal(created.length,1);assert.deepEqual(magnet.at(-1),[null,null]);
 assert.deepEqual(shield.at(-1),[null,null]);
});

test('death, final, disconnect and hidden tabs reset warning; old renderer remains playable',()=>{
 const {context:c,created}=uiHarness();
 const scenarios=[
  ()=>c.paintTrainingPowers(active,{...own,alive:false}),
  ()=>c.paintTrainingPowers({round:{phase:'finished'}},own),
  ()=>{c.online=false;c.paintTrainingPowers();c.online=true;},
  ()=>{c.document.hidden=true;c.paintTrainingPowers(active,own);c.document.hidden=false;},
  ()=>{c.awaiting=true;c.paintTrainingPowers(active,own);c.awaiting=false;}
 ];
 for(const disrupt of scenarios){
  c.paintTrainingPowers(active,own);assert.equal(created[0].hidden,false);
  disrupt();assert.equal(created[0].hidden,true);
  c.paintTrainingPowers(active,{...own,x:125});assert.equal(created[0].hidden,true);
 }
 const old=uiHarness(null);
 old.context.paintTrainingPowers(active,own);
 assert.equal(old.created.length,0);assert.equal(old.magnet[0][1],own);
});

test('free arena shows the wall cue only with current data, without extra training powers or timed advantage',()=>{
 const {context:c,created,magnet,shield}=uiHarness();
 const arena={rules:'v1'};
 c.session={mode:'sandbox'};
 c.paintTrainingPowers(arena,own);
 assert.equal(created[0].hidden,false);
 c.awaiting=true;c.paintTrainingPowers(arena,own);assert.equal(created[0].hidden,true);
 c.awaiting=false;c.paintTrainingPowers(arena,own);assert.equal(created[0].hidden,false);
 c.paintTrainingPowers(arena,{...own,alive:false});assert.equal(created[0].hidden,true);
 c.session={mode:'timed'};c.paintTrainingPowers(active,own);assert.equal(created[0].hidden,true);
 c.session={mode:'sandbox',quick:true};c.paintTrainingPowers(arena,own);assert.equal(created[0].hidden,true);
 assert.deepEqual(magnet.at(-1),[null,null]);assert.deepEqual(shield.at(-1),[null,null]);
});

test('the Endless minimap legend needs a supported renderer and a fresh living arena seat',()=>{
 const {context:c}=uiHarness();
 const endless={rules:'v2'};
 const show=()=>c.paintTrainingPowers(endless,own);
 c.session={mode:'sandbox'};
 show();assert.equal(c.endlessMapHelp.hidden,false);
 for(const frame of [{rules:'v1'}, {rules:'v2',round:{phase:'active'}}, null]){
  c.paintTrainingPowers(frame,own);assert.equal(c.endlessMapHelp.hidden,true);show();
 }
 c.paintTrainingPowers(endless,{...own,alive:false});
 assert.equal(c.endlessMapHelp.hidden,true);show();
 c.awaiting=true;show();assert.equal(c.endlessMapHelp.hidden,true);
 c.awaiting=false;show();assert.equal(c.endlessMapHelp.hidden,false);
 c.drawEndlessMapPickups=null;show();assert.equal(c.endlessMapHelp.hidden,true);
});

test('hiding the map also hides its legends but keeps training warnings and power state',()=>{
 const {context:c,created,magnet}=uiHarness();
 c.paintTrainingPowers(active,own);
 assert.equal(c.wideMapHelp.hidden,false);
 c.preferences.minimap='off';
 c.paintTrainingPowers(active,own);
 assert.equal(c.wideMapHelp.hidden,true);
 assert.equal(created[0].hidden,false);assert.equal(magnet.at(-1)[1],own);
 c.session={mode:'sandbox'};
 c.paintTrainingPowers({rules:'v2'},own);
 assert.equal(c.endlessMapHelp.hidden,true);
 c.preferences.minimap='always';
 c.paintTrainingPowers({rules:'v2'},own);
 assert.equal(c.endlessMapHelp.hidden,false);
});
