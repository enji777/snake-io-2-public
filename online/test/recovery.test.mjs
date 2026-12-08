import test from 'node:test';
import assert from 'node:assert/strict';
import {RECOVERY_WINDOW_MS,retryWait,streamEndReason,watchSnapshots} from '../public/recovery.js';

test('retry budget spans server session retention and is capped',()=>{
  let t=0,attempt=1,wait;
  while((wait=retryWait(attempt++,t))!==null){
    assert.ok(wait>0&&wait<=3000);t+=wait;
  }
  assert.equal(t,RECOVERY_WINDOW_MS);assert.ok(t>=60000);
});
test('a stream that never finishes is timed out after the last actual snapshot',()=>{
  let now=0,timer=null,timedOut=0;
  const guard=watchSnapshots(()=>timedOut++,{now:()=>now,timeoutMs:100,later:(fn,delay)=>{timer={fn,at:now+delay};return timer;},cancel:()=>{timer=null;}});
  now=80;guard.seen();now=100;timer.fn();
  assert.equal(timedOut,0);assert.equal(timer.at,180);
  now=180;timer.fn();assert.equal(timedOut,1);
  guard.stop();assert.equal(timer,null);
});

test('only a recognized server response ends a pending reconnect',()=>{
 assert.equal(streamEndReason(401,'staging_access_required'),'access');
 assert.equal(streamEndReason(401,'session_unavailable'),'session');
 assert.equal(streamEndReason(404,'room_not_found'),'room');
 assert.equal(streamEndReason(404,'not_found'),null);
 assert.equal(streamEndReason(404,null),null);
 assert.equal(streamEndReason(503,'room_not_found'),null);
});
