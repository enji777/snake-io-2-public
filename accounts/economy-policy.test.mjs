import test from 'node:test';
import assert from 'node:assert/strict';
import {DAILY_REWARD_POLICY,DAILY_REWARD_PER_MATCH,DAILY_REWARD_LIMIT,allocateDailyReward,rewardUtcDay}
 from './economy-policy.mjs';
import {canonicalFinal,DAILY_REWARD_POLICY as receiptPolicy} from './match-final.mjs';

const oldFinish=Date.UTC(2032,1,29,23,59,59,999);
const newFinish=oldFinish+1;
const give=(finishedAt,alreadyCredited,requestedCoins=10)=>
 allocateDailyReward({finishedAt,requestedCoins,alreadyCredited});

test('reward time is the original UTC finish (not the clock at delivery)',()=>{
 assert.equal(rewardUtcDay(oldFinish),'2032-02-29');
 assert.equal(rewardUtcDay(newFinish),'2032-03-01');
 assert.equal(rewardUtcDay(0),'1970-01-01');
 assert.equal(rewardUtcDay(253402300799999),'9999-12-31');
 // Deliver tomorrow's result first, then an earlier final after midnight.
 const newer=give(newFinish,0),laterDelivered=give(oldFinish,48);
 assert.deepEqual(newer,{earnedDay:'2032-03-01',coins:10,reason:'paid'});
 assert.deepEqual(laterDelivered,{earnedDay:'2032-02-29',coins:2,reason:'paid'});
 assert.deepEqual(give(oldFinish,50),{earnedDay:'2032-02-29',coins:0,reason:'daily_cap'});
});

test('daily allocation issues 50 in total, records zero, and does not undo legacy credit',()=>{
 assert.equal(DAILY_REWARD_PER_MATCH,10);
 assert.equal(DAILY_REWARD_LIMIT,50);
 let credited=0;
 const actual=Array.from({length:6},()=>{
  const {coins,reason}=give(oldFinish,credited);
  credited+=coins;
  assert.equal(reason,coins?'paid':'daily_cap');
  return coins;
 });
 assert.deepEqual(actual,[10,10,10,10,10,0]);
 assert.equal(credited,50);
 assert.equal(give(oldFinish,49,6).coins,1);
 assert.equal(give(oldFinish,65).coins,0);
 assert.equal(give(oldFinish,Number.MAX_SAFE_INTEGER).coins,0);
});

test('daily allocation rejects malformed or unsafe receipts and totals without coercion',()=>{
 for(const bad of [undefined,null,-1,1.5,NaN,Infinity,'10',253402300800000])
  assert.throws(()=>rewardUtcDay(bad),/invalid_reward_finish_time/);
 for(const bad of [null,0,-1,11,1.5,NaN,Infinity,'10'])
  assert.throws(()=>give(oldFinish,0,bad),/invalid_daily_reward_request/);
 assert.throws(()=>allocateDailyReward({finishedAt:oldFinish,alreadyCredited:0}),/invalid_daily_reward_request/);
 for(const bad of [undefined,null,-1,1.5,NaN,Infinity,'0',Number.MAX_SAFE_INTEGER+1])
  assert.throws(()=>give(oldFinish,bad),/invalid_daily_reward_credited/);
});

test('canonical saved payload stays byte-identical for historical and capped receipts',()=>{
 const ranking=[{id:'sample-seat-A',nick:'Pilot',score:4,rank:1}];
 const sample={matchId:'sample-match-0001',arena:'ice',cause:'time',ranking,
  awards:[{userId:1,coins:10,seat:'sample-seat-A'}]};
 const legacy='{"arena":"ice","cause":"time","ranking":[{"id":"sample-seat-A","nick":"Pilot","score":4,"rank":1}],"awards":[{"userId":1,"coins":10,"seat":"sample-seat-A"}]}';
 assert.equal(canonicalFinal(sample),legacy);
 assert.equal(receiptPolicy,DAILY_REWARD_POLICY);
 const capped={...sample,rewardPolicy:DAILY_REWARD_POLICY,finishedAt:oldFinish};
 const cappedBytes=legacy.replace('"ranking":','"rewardPolicy":"daily-cap-v1","finishedAt":'+oldFinish+',"ranking":');
 assert.equal(canonicalFinal(capped),cappedBytes);
 const inflated=[{userId:1,coins:11,seat:'sample-seat-A'}];
 assert.equal(JSON.parse(canonicalFinal({...sample,awards:inflated})).awards[0].coins,11);
 assert.throws(()=>canonicalFinal({...capped,awards:inflated}),/invalid_match_final/);
 assert.throws(()=>canonicalFinal({...sample,finishedAt:oldFinish}),/invalid_match_final/);
 assert.throws(()=>canonicalFinal({...capped,finishedAt:-1}),/invalid_match_final/);
 assert.throws(()=>canonicalFinal({...capped,rewardPolicy:'unknown'}),/invalid_match_final/);
});
