import test from 'node:test';
import assert from 'node:assert/strict';
import {RANKED_RULES} from '../ranked-policy.mjs';
import {createRankedReadyQueue,RANKED_READY_QUEUE_LIMIT} from '../ranked-ready-queue.mjs';

const idPattern=/^[a-f0-9]{64}$/;
function fixture(options={}){
  let at=100;
  const queue=createRankedReadyQueue({now:()=>at,makeId:()=> 'deterministic-entropy',...options});
  const put=(accountId,overrides={})=>queue.enqueue({accountId,rating:1000,revision:0,eligiblePriorMatches:10,allowed:true,...overrides});
  return {queue,put,setAt:time=>{at=time;},advance:duration=>{at+=duration;}};
}

test('eligible authoritative accounts enroll once, never against a second tab of the same account',()=>{
  const {queue,put}=fixture();
  assert.throws(()=>put(null),/invalid_ranked_account/);
  assert.throws(()=>put(1,{allowed:'true'}),/invalid_ranked_ticket/);
  assert.equal(put(1,{eligiblePriorMatches:9}).outcome,'ineligible');
  assert.equal(put(1,{allowed:false}).outcome,'ineligible');
  assert.deepEqual(queue.read(1),{state:'idle'});
  const first=put(1);
  assert.equal(first.outcome,'enrolled');
  assert.match(first.view.ticketId,idPattern);
  assert.deepEqual(Object.keys(first.view),['state','ticketId','waitMs','offerQuickChoice']);
  assert.deepEqual(put(1,{rating:9000}),{outcome:'already_enrolled',view:first.view});
  assert.equal(queue.tick(),0);
  assert.equal(queue.read(1).state,'searching');
});

test('server tick matches earliest mutually compatible tickets with a stable tie',()=>{
  const {queue,put,advance}=fixture();
  put(5,{rating:1000});put(3,{rating:1100});put(2,{rating:1100});put(7,{rating:1300});
  assert.equal(queue.tick(),1);
  const a=queue.read(2),b=queue.read(3);
  assert.equal(a.proposalId,b.proposalId);
  assert.notEqual(a.proposalId,queue.read(5).proposalId);
  assert.equal(a.state,'ready_check');
  assert.equal(queue.read(7).state,'searching');
  // Newer subject has only ±100 at first; both windows must expand.
  advance(15_000);
  put(8,{rating:1150});
  assert.equal(queue.tick(),0);
  advance(15_000);
  assert.equal(queue.tick(),1);
  assert.equal(queue.read(5).proposalId,queue.read(8).proposalId);
  assert.equal(queue.read(7).state,'searching');
});

test('search window expands on both ends and Quick only appears as a choice at 90 seconds',()=>{
  const {queue,put,advance}=fixture();
  put(11,{rating:1000});
  advance(15_000);
  put(12,{rating:1101});
  assert.equal(queue.tick(),0);
  advance(15_000);
  assert.equal(queue.tick(),1);
  assert.equal(queue.read(11).proposalId,queue.read(12).proposalId);
  put(13,{rating:9999});
  advance(89_999);
  assert.equal(queue.read(13).offerQuickChoice,false);
  advance(1);
  assert.equal(queue.tick(),0);
  assert.equal(queue.read(13).offerQuickChoice,true);
  assert.equal(queue.read(13).state,'searching');
});

test('both READY confirmations produce exactly one canonical internal handoff and reserve seats',()=>{
  const {queue,put,advance}=fixture();
  put(22,{rating:1050,revision:3});
  advance(13);
  put(21,{rating:950,revision:8});
  assert.equal(queue.tick(),1);
  const before=queue.read(22),{proposalId}=before;
  assert.match(proposalId,idPattern);
  assert.deepEqual(before,{state:'ready_check',proposalId,deadline:113+RANKED_RULES.readyMs,ready:false});
  assert.equal(queue.accept(21,proposalId).outcome,'ready');
  assert.deepEqual(queue.read(21),{...before,ready:true});
  assert.equal(queue.read(22).ready,false);
  const repeatBefore=queue.accept(21,proposalId);
  assert.equal(repeatBefore.outcome,'already_ready');
  assert.equal('handoff' in repeatBefore,false);
  advance(19);
  const second=queue.accept(22,proposalId);
  assert.deepEqual(second,{outcome:'handoff',view:{state:'handoff',proposalId},handoff:{
    proposalId,version:RANKED_RULES.version,arena:RANKED_RULES.arena,readyAt:132,
    players:[{accountId:21,rating:950,revision:8},{accountId:22,rating:1050,revision:3}],
  }});
  assert.equal(Object.isFrozen(second.handoff.players[0]),true);
  assert.equal('handoff' in queue.accept(22,proposalId),false);
  assert.equal('handoff' in queue.accept(21,proposalId),false);
  advance(90_000);
  assert.equal(queue.tick(),0);
  assert.equal(queue.cancel(21,{proposalId}).outcome,'cannot_cancel_handoff');
  assert.equal(put(22).outcome,'already_enrolled');
  assert.equal(queue.finishHandoff(proposalId),true);
  assert.equal(queue.finishHandoff(proposalId),false);
  assert.deepEqual(queue.read(21),{state:'idle'});
  assert.equal(put(22).outcome,'enrolled');
});

test('expiry is exclusive: only the confirmed side is requeued at its original time',()=>{
  const {queue,put,setAt}=fixture();
  const original=put(31).view.ticketId;
  setAt(900);
  put(32);
  queue.tick();
  const {proposalId,deadline}=queue.read(31);
  assert.equal(queue.finishHandoff(proposalId),false);
  setAt(deadline-1);
  assert.equal(queue.accept(31,proposalId).outcome,'ready');
  setAt(deadline);
  assert.deepEqual(queue.accept(32,proposalId),{outcome:'unavailable',view:{state:'idle'}});
  assert.deepEqual(queue.read(31),{state:'searching',ticketId:original,waitMs:deadline-100,offerQuickChoice:false});
  put(32);
  queue.tick();
  const current=queue.read(31);
  assert.notEqual(current.proposalId,proposalId);
  assert.equal(current.ready,false);
  assert.equal(queue.accept(32,proposalId).outcome,'unavailable');
  assert.equal(queue.read(32).ready,false);
});

test('if nobody confirms, both are removed when the deadline expires',()=>{
  const {queue,put,setAt}=fixture();
  put(41);put(42);
  queue.tick();
  setAt(queue.read(41).deadline);
  assert.equal(queue.tick(),0);
  assert.deepEqual(queue.read(41),{state:'idle'});
  assert.deepEqual(queue.read(42),{state:'idle'});
});

test('declining returns counterpart at original time even before they confirm',()=>{
  const {queue,put,advance}=fixture();
  const original=put(51).view.ticketId;
  advance(4_000);
  put(52);queue.tick();
  const {proposalId}=queue.read(52);
  assert.equal(queue.cancel(52,{proposalId}).outcome,'declined');
  assert.deepEqual(queue.read(52),{state:'idle'});
  assert.deepEqual(queue.read(51),{state:'searching',ticketId:original,waitMs:4_000,offerQuickChoice:false});
  assert.equal(queue.cancel(51,{proposalId}).outcome,'unavailable');
  assert.equal(queue.cancel(51,{ticketId:original}).outcome,'cancelled');
  assert.equal(put(51).outcome,'enrolled');
  assert.equal(queue.cancel(51,{ticketId:original}).outcome,'unavailable');
});

test('trusted account scope and references stop other tabs or pairs from acting on stale proposals',()=>{
  const {queue,put}=fixture();
  const a=put(61).view.ticketId;
  put(62);put(63,{rating:1400});put(64,{rating:1400});
  queue.tick();
  const {proposalId}=queue.read(61),other=queue.read(63).proposalId;
  assert.notEqual(other,proposalId);
  assert.equal(queue.accept(633,proposalId).outcome,'unavailable');
  assert.equal(queue.accept(63,proposalId).outcome,'unavailable');
  assert.equal(queue.cancel(64,{proposalId}).outcome,'unavailable');
  assert.equal(queue.cancel(61,{ticketId:a}).outcome,'unavailable');
  assert.throws(()=>queue.cancel(61,{ticketId:a,proposalId}),/invalid_ranked_cancel_reference/);
  assert.equal(queue.read(64).ready,false);
  assert.equal(queue.read(61).ready,false);
});

test('capacity includes ready and handed-off accounts; monotonic timer is fail closed',()=>{
  assert.throws(()=>createRankedReadyQueue({maxEntries:RANKED_READY_QUEUE_LIMIT+1}),/invalid_ranked_queue_options/);
  const {queue,put,setAt}=fixture({maxEntries:2});
  put(71);put(72);queue.tick();
  const {proposalId}=queue.read(71);
  assert.equal(put(73).outcome,'ranked_queue_full');
  queue.accept(71,proposalId);queue.accept(72,proposalId);
  assert.equal(put(73).outcome,'ranked_queue_full');
  setAt(99);
  assert.throws(()=>queue.finishHandoff(proposalId),/invalid_ranked_queue_time/);
  setAt(100);
  assert.equal(queue.read(71).state,'handoff');
  assert.equal(queue.finishHandoff(proposalId),true);
  assert.equal(put(73).outcome,'enrolled');
});
