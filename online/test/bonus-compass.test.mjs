import test from 'node:test';
import assert from 'node:assert/strict';
import {offscreenBonusHint} from '../public/motion.js';
const view={x:200,y:200,width:300,height:300},world={width:1024,height:704},head={x:350,y:350};
test('bonus compass points toward the closest fully off-screen pickup and ignores on-screen food',()=>{
 const list=[{kind:'double',x:900,y:610},{kind:'speed',x:630,y:352},{kind:'magnet',x:360,y:350},{kind:'magnet',x:506,y:400}];
 assert.deepEqual(offscreenBonusHint(list,view,world,head),{kind:'speed',sector:0});
 assert.deepEqual(offscreenBonusHint([list[0]],view,world,head),{kind:'double',sector:1});
 assert.equal(offscreenBonusHint(list.slice(2),view,world,head),null);
 assert.deepEqual(offscreenBonusHint([{kind:'magnet',x:180,y:175}],view,world,head),{kind:'magnet',sector:5});
});
test('bad camera and malformed or out-of-arena pickups never leave a fake hint',()=>{
 for(const bad of [{kind:'unknown',x:620,y:350},{kind:'speed',x:NaN,y:350},{kind:'speed',x:1300,y:500},null])
  assert.equal(offscreenBonusHint([bad],view,world,head),null);
 assert.equal(offscreenBonusHint([{kind:'speed',x:550,y:350}],{...view,width:0},world,head),null);
});
