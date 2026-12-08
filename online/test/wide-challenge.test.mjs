import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
const js=await readFile(new URL('../public/client.js',import.meta.url),'utf8');

function fixture(){
 const status={hidden:true,textContent:''},recap={hidden:true,textContent:'',dataset:{}};
 const scope={document:{hidden:false},session:{wideTraining:true,training:true,id:'me'},online:true,
  $:id=>id==='wide-challenge-hud'?status:id==='wide-challenge-recap'?recap:null};
 const slice=(a,b)=>js.slice(js.indexOf(a),js.indexOf(b));
 const api=runInNewContext(slice('function wideTraining(', 'function trainingPickup(')+
  slice('function magnetLeft(', 'let powersHud=')+
  slice('function observedPortalHop(', 'function portalHopLabel(')+
  '\n({paintWideChallenge,resetWideChallenge})',scope);
 const send=(number,phase,proof={})=>api.paintWideChallenge({round:{number,phase}},{id:'me',alive:true,...proof});
 return {scope,status,recap,send,...api};
}

test('wide bonus checklist accepts only own witnessed state, in any order, and retains it across stream loss',()=>{
 const x=fixture();x.resetWideChallenge(true);
 x.send(1,'active',{bodyShield:true,id:'peer'});
 assert.equal(x.status.hidden,true);
 x.send(1,'active',{portalSerial:1,portalHop:{from:'a',to:'a'}});
 assert.match(x.status.textContent,/^0\/3/);
 x.send(1,'active',{portalSerial:1,portalHop:{from:'b',to:'a'}});
 assert.match(x.status.textContent,/^1\/3.*Портал ✓/);
 x.send(1,'active',{bodyShieldBrokenMs:15});
 x.scope.online=false;x.paintWideChallenge(null);
 assert.equal(x.status.hidden,true);
 x.scope.online=true;x.send(1,'active',{magnetMs:3800});
 assert.match(x.status.textContent,/^3\/3.*Магнит ✓.*Щит ✓.*Портал ✓/);
 x.send(1,'active',{magnetMs:3300});
 assert.match(x.status.textContent,/^3\/3/);
 x.send(1,'finished');
 assert.equal(x.recap.textContent,'Бонусы: 3 из 3. Задание выполнено!');
 assert.equal(x.recap.dataset.replay,'1');
 x.send(2,'active');
 assert.match(x.status.textContent,/^0\/3/);
 assert.equal(x.recap.hidden,true);
});

test('plain wide and ordinary training never display the challenge',()=>{
 const x=fixture();x.send(1,'active',{bodyShield:true,magnetMs:900});
 assert.equal(x.status.hidden,true);
 x.resetWideChallenge(true);x.scope.session.wideTraining=false;
 x.send(1,'active',{bodyShield:true,magnetMs:900});
 x.send(1,'finished');
 assert.equal(x.status.hidden,true);
 assert.equal(x.recap.hidden,true);
});

test('guide points to the nearest disclosed unfinished objective, with a stable tie break',async()=>{
 const {nearestTrainingTarget}=await import('../public/motion.js');
 const own={alive:true,x:100,y:100},world={width:400,height:300};
 const bonus=[{kind:'magnet',x:200,y:100},{kind:'shield',x:60,y:140}];
 const gates=[{id:'b',x:100,y:20},{id:'a',x:108,y:100}];
 const plan=(m,b=bonus,g=gates)=>nearestTrainingTarget(own,world,m,b,g);
 assert.equal(plan(0).label,'Портал А');
 assert.equal(plan(0).direction,'рядом');
 assert.equal(plan(4).label,'Щит');
 assert.equal(plan(4).direction,'слева внизу');
 assert.equal(plan(6).label,'Магнит');
 assert.equal(plan(6).direction,'справа');
 assert.equal(plan(7),null);
 assert.equal(plan(6,[{kind:'magnet',x:401,y:20}],[]),null);
 assert.equal(plan(0,[{kind:'shield',x:150,y:100},{kind:'magnet',x:50,y:100}],[]).label,'Магнит');
 assert.equal(nearestTrainingTarget({...own,alive:false},world,0,bonus,gates),null);
});

test('the minimap outline uses the exact pickup/portal inset and clips decorative strokes',async()=>{
 const {drawTrainingTargetOutline}=await import('../public/visual.js');
 const calls=[];
 const g={save:()=>calls.push('save'),restore:()=>calls.push('restore'),beginPath(){},
  rect:(...a)=>calls.push(a),clip:()=>calls.push('clip'),arc:(...a)=>calls.push(a.slice(0,3)),stroke(){}};
 const map={x:11,y:3,w:96,h:64,worldW:1536,worldH:1056};
 drawTrainingTargetOutline(g,map,{x:0,y:0,kind:'portal'});
 assert.deepEqual(calls,['save',[12,4,94,62],'clip',[19,11,7.3],'restore']);
 calls.length=0;
 drawTrainingTargetOutline(g,map,{x:0,y:0,kind:'magnet'});
 assert.deepEqual(calls,['save',[12,4,94,62],'clip',[17,9,7.3],'restore']);
});
