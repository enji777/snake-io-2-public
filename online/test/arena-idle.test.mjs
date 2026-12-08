import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const js=readFileSync(new URL('../public/client.js',import.meta.url),'utf8');
const code=js.slice(js.indexOf('function arenaMotionPhase('),js.indexOf('function syncFoodLayer('));
const {arenaMotionPhase,idlePlayersChanged}=runInNewContext(code+'\n({arenaMotionPhase,idlePlayersChanged});');

test('only countdown, active and free arena require continuous canvas animation',()=>{
 assert.equal(arenaMotionPhase(null),false);
 assert.equal(arenaMotionPhase({players:[]}),true);
 for(const phase of ['countdown','active'])assert.equal(arenaMotionPhase({round:{phase}}),true,phase);
 for(const phase of ['waiting','settling','finished'])assert.equal(arenaMotionPhase({round:{phase}}),false,phase);
});

test('static room scenes repaint only on relevant player changes',()=>{
 const me={id:'me',alive:true,x:10,y:15,nick:'Me',color:'#123456',heading:0,bodySerial:4};
 const before={players:[me,{id:'guest',alive:false,x:4,nick:'Guest'}]};
 const next=(own=me,other=before.players[1])=>({players:[own,other]});
 assert.equal(idlePlayersChanged(before,next({...me,boost:true,ack:33}, {...before.players[1],x:9})),false);
 for(const mutation of [{x:11},{bodySerial:5},{alive:false},{nick:'Renamed'},{shield:2}])
  assert.equal(idlePlayersChanged(before,next({...me,...mutation})),true);
 assert.equal(idlePlayersChanged(before,{players:[me]}),true);
 assert.equal(idlePlayersChanged(before,next(me,{id:'new',alive:false})),true);
});

test('known feed interruption parks active, countdown and free rendering',()=>{
 for(const round of [null,{phase:'active'},{phase:'countdown'}])
  assert.equal(arenaMotionPhase({round},false),false);
 assert.match(js,/arenaMotionPhase\(snapshot,connected\)/);
});
test('disconnected heading uses the accepted point instead of client prediction',()=>{
 const me={alive:true,x:10,y:15,heading:1};
 const sandbox={pose:{x:12,y:15},roundPlaying:()=>true};
 const draw=runInNewContext(js.slice(js.indexOf('function drawOwn('),js.indexOf('function minimap('))+'\ndrawOwn',sandbox);
 assert.equal(draw(me,500,16,false),me);
 assert.equal(sandbox.pose,null);
});
