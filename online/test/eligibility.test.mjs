import test from 'node:test';
import assert from 'node:assert/strict';
import {isRewardRoom,eligibleSeats} from '../match-eligibility.mjs';
test('only admitted signed-in seats from normal timed rooms are economically eligible',()=>{
 const roster=[{id:'one'},{id:'guest',accountId:7,coins:99},{id:'duplicate'},{id:'other'}];
 const checks=new Map([['one',3],['duplicate',3],['other',9],['absent',4]]);
 const timed={round:{}};
 assert.equal(isRewardRoom(timed),true);
 assert.deepEqual([...eligibleSeats(timed,roster,checks)],[['one',3],['other',9]]);
 assert.equal(eligibleSeats(timed,roster,new Map()).size,0);
 for(const room of [{round:null},{round:{},quick:true},{round:{},training:true}]){
  assert.equal(isRewardRoom(room),false);
  assert.equal(eligibleSeats(room,roster,checks).size,0);
 }
});
