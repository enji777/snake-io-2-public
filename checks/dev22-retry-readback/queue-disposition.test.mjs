import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeQueueDisposition as summarize} from './queue-disposition.mjs';

const waiting = Object.freeze({
  state:'pending',retryDue:false,ageBucket:'gte_5m',attempts:255,attemptsClipped:true,
});
const due = Object.freeze({...waiting,retryDue:true});
const blocked = reason => ({state:'blocked',reason});
const full = (...rows) => ({coverage:'complete',rows});
const unavailable = {message:'queue_disposition_unavailable'};

test('explicit trusted complete empty selection is not inferred from absence', () => {
  const x = summarize(full());
  assert.equal(x.schema,'own-reward-queue-disposition-v1');
  assert.equal(x.coverage,'complete');
  assert.equal(x.sampledRows,0);
  assert.deepEqual(x.pending,{sampledTotal:0,sampledDue:0,sampledWaiting:0});
  assert.equal(x.blocked.sampledTotal,0);
  for (const v of [undefined,null,{}, {rows:[]}, {coverage:'complete'}, {coverage:'unknown',rows:[]}])
    assert.throws(() => summarize(v),unavailable);
});

test('old capped retries remain pending whether waiting or due; explicit blocked never counts as due', () => {
  const x = summarize(full(waiting,due,blocked('final_integrity_conflict'),
    blocked('unsupported_reward_policy'),blocked('invalid_award_contract')));
  assert.equal(x.sampledRows,5);
  assert.deepEqual(x.pending,{sampledTotal:2,sampledDue:1,sampledWaiting:1});
  assert.deepEqual(x.blocked,{sampledTotal:3,sampledByReason:{
    final_integrity_conflict:1,unsupported_reward_policy:1,invalid_award_contract:1,
  }});
  assert.doesNotMatch(JSON.stringify(x),/gte_5m|attempts|retryDue/);
  assert.ok(Object.isFrozen(x)&&Object.isFrozen(x.pending)&&Object.isFrozen(x.blocked.sampledByReason));
});

test('64 rows may be complete or a bounded prefix, never silently truncated', () => {
  const rows = Array.from({length:64},() => ({...waiting}));
  assert.equal(summarize({coverage:'bounded_prefix',rows}).coverage,'bounded_prefix');
  assert.equal(summarize({coverage:'complete',rows}).coverage,'complete');
  assert.equal(summarize({coverage:'bounded_prefix',rows}).pending.sampledWaiting,64);
  assert.throws(() => summarize({coverage:'bounded_prefix',rows:rows.slice(1)}),unavailable);
  assert.throws(() => summarize({coverage:'bounded_prefix',rows:[...rows,waiting]}),unavailable);
  assert.throws(() => summarize({coverage:'complete',rows:[...rows,waiting]}),unavailable);
});

test('unknown, contradictory or leaking rows never downgrade to a partial result', () => {
  for (const v of [
    {state:'applied'}, {state:'not_eligible'}, {state:'queued'}, {state:'blocked'},
    blocked('transient_timeout'), blocked('untrusted free text'),
    {...blocked('invalid_award_contract'),retryDue:false},
    {...due,reason:'invalid_award_contract'},
    {...waiting,retryDue:0}, {...waiting,attempts:254},
    {...waiting,attempts:256}, {...waiting,ageBucket:'unknown'},
    {...waiting,accountId:'ignore-me'}, {...waiting,lastError:'nope'},
    {...blocked('unsupported_reward_policy'),receipt:'nope'},
  ]) assert.throws(() => summarize(full(due,v)),unavailable);
});

test('adapter must use plain own data: sparse arrays, accessors and dynamic values are rejected', () => {
  let read = false;
  const row = {...waiting};
  Object.defineProperty(row,'state',{enumerable:true,get(){read=true;return 'pending';}});
  const values = [Array(2), [row], [new Proxy(waiting,{})], new Proxy([waiting],{}),
    Object.assign([waiting],{extra:0})];
  for (const rows of values) assert.throws(() => summarize({coverage:'complete',rows}),unavailable);
  assert.equal(read,false);
  assert.throws(() => summarize(new Proxy(full(waiting),{})),unavailable);
});
