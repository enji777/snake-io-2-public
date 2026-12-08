import assert from 'node:assert/strict';
import test from 'node:test';
import {projectQueueRetryReadback as project} from './queue-retry-readback-model.mjs';

test('newly committed retry and due pending are distinct facts, not a financial result',()=>{
  const result=project({
    command:{result:'accepted',readback:'committed_now'},
    currentEvent:{state:'pending',retryDue:true},
  });
  assert.deepEqual(result,{
    schema:'own-reward-retry-readback-v1',
    command:{messageKey:'queue_retry_accepted_now',outcome:'accepted'},
    currentEvent:{messageKey:'queue_event_pending_due',state:'pending'},
  });
  assert.equal(Object.isFrozen(result),true);
  assert.equal(Object.isFrozen(result.command),true);
  assert.equal(Object.isFrozen(result.currentEvent),true);
});

test('recorded accepted decision does not assert the event is presently pending or paid',()=>{
  for (const [currentEvent,state,note] of [
    [{state:'settled'},'settled','queue_event_currently_settled'],
    [{state:'blocked',reason:'invalid_award_contract'},'blocked','queue_event_currently_blocked'],
    [{state:'pending',retryDue:false},'pending','queue_event_pending_waiting'],
    [{state:'unknown'},'unknown','queue_event_current_state_unknown'],
  ]){
    const value=project({command:{result:'accepted',readback:'existing_receipt'},currentEvent});
    assert.equal(value.command.messageKey,'queue_retry_previously_accepted');
    assert.equal(value.currentEvent.messageKey,note);
    assert.equal(value.currentEvent.state,state);
    assert.doesNotMatch(JSON.stringify(value),/payout|paid|wallet|ledger/i);
  }
});

test('a known rejection is not accepted; an uncertain ack cannot pretend rejection or change state',()=>{
  assert.equal(project({
    command:{result:'rejected',reason:'already_settled'},currentEvent:{state:'settled'},
  }).command.messageKey,'queue_retry_rejected_settled');
  assert.equal(project({
    command:{result:'rejected',reason:'not_blocked'},currentEvent:{state:'pending',retryDue:false},
  }).command.messageKey,'queue_retry_rejected_not_blocked');
  const uncertain=project({
    command:{result:'unknown'},currentEvent:{state:'pending',retryDue:true},
  });
  assert.equal(uncertain.command.messageKey,'queue_retry_outcome_unknown');
  assert.equal(uncertain.currentEvent.state,'pending');
});

test('explicit blocked reason shares the disposition allowlist, not age or attempts',()=>{
  for (const reason of ['final_integrity_conflict','unsupported_reward_policy','invalid_award_contract']){
    assert.deepEqual(project({command:{result:'unknown'},currentEvent:{state:'blocked',reason}}).currentEvent,{
      messageKey:'queue_event_currently_blocked',state:'blocked',reason,
    });
  }
  assert.throws(()=>project({
    command:{result:'unknown'},currentEvent:{state:'blocked',reason:'unknown_reason'},
  }),{message:'queue_retry_readback_unavailable'});
});

test('raw audit ids, timestamps, status guesses, unknown reasons and malformed rows fail closed',()=>{
  for (const bad of [
    {command:{result:'accepted',readback:'success'},currentEvent:{state:'settled'}},
    {command:{result:'unknown',requestId:'private-token'},currentEvent:{state:'unknown'}},
    {command:{result:'unknown',timestamp:42},currentEvent:{state:'unknown'}},
    {command:{result:'unknown'},currentEvent:{state:'blocked',retryDue:true,reason:'invalid_award_contract'}},
    {command:{result:'rejected',reason:'raw-error'},currentEvent:{state:'pending',retryDue:true}},
    {command:{result:'unknown'},currentEvent:{state:'pending',retryDue:1}},
    {command:{result:'unknown'},currentEvent:{state:'settled',walletId:'private-token'}},
    {command:{result:'unknown'},currentEvent:{state:'unknown',attempts:120}},
    {command:{result:'unknown'},currentEvent:{state:'unknown'},eventId:'private-token'},
  ]) assert.throws(()=>project(bad),{message:'queue_retry_readback_unavailable'});
});

test('custom prototypes, proxies, getters and extra symbol keys cannot supply readback facts',()=>{
  let touched=0;
  const getter={};
  Object.defineProperty(getter,'result',{enumerable:true,get(){touched++;return 'unknown';}});
  const proxy=new Proxy({state:'unknown'},{getOwnPropertyDescriptor(){touched++;return undefined;}});
  for (const row of [
    {command:getter,currentEvent:{state:'unknown'}},
    {command:{result:'unknown'},currentEvent:proxy},
    {command:Object.create({result:'unknown'}),currentEvent:{state:'unknown'}},
    {command:{result:'unknown',[Symbol()]:42},currentEvent:{state:'unknown'}},
  ]) assert.throws(()=>project(row),{message:'queue_retry_readback_unavailable'});
  assert.equal(touched,0);
});
