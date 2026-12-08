import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizePairedTiming} from './paired-timing.mjs';

const offered = [0, 40, 205, 245, 285, 325];
const received = [5, 45, 215, 390, 410, 530];
const makeWrites = (offset = 0) => offered.map((offeredAt, index) => ({
  offeredAt: offeredAt + offset,
  // A local write callback is not transport acknowledgement; a callback can
  // be observed after the client receives this frame in the same process.
  callbackAt: index === 3 ? 395 + offset : null,
  backpressured: index === 3,
}));

test('paired stream summary distinguishes a delayed offer from post-offer timing spread', () => {
  const result = summarizePairedTiming(makeWrites(), received);
  assert.equal(result.snapshots, 6);
  assert.equal(result.lateReceiveCount, 2, '120 ms is not a late gap');
  assert.equal(result.senderGapCount, 1, '170 ms receive gap followed a 165 ms offer gap');
  assert.equal(result.postOfferSpreadCount, 1, '175 ms receive gap followed only a 40 ms offer gap');
  assert.equal(result.backpressuredWrites, 1);
  assert.equal(result.maxReceiveGapMs, 175);
  assert.equal(result.maxOfferGapMs, 165);
  assert.deepEqual(result.longestLateGap, {
    receiveGapMs: 175,
    offerGapMs: 40,
    receiveAfterOfferMs: 145,
    previousReceiveAfterOfferMs: 10,
    writeCallbackAfterOfferMs: 150,
    backpressured: true,
  });
});

test('same-clock offsets and mutable inputs do not leak through the summary', () => {
  const base = summarizePairedTiming(makeWrites(), received);
  const offset = 123456789;
  const writes = makeWrites(offset);
  const receipts = received.map(at => at + offset);
  const secret = 'fixture-token-do-not-copy';
  writes[3].token = secret;
  writes[3].payload = {room: secret};
  const shifted = summarizePairedTiming(writes, receipts);
  writes[3].offeredAt = 999999999;
  receipts[3] = 999999999;
  assert.deepEqual(shifted, base, 'summary contains relative durations and counts, not raw timestamps');
  const wire = JSON.stringify(shifted);
  assert.doesNotMatch(wire, /123456789|999999999|offeredAt|callbackAt|cookie|payload|token|room/i);
});

test('mismatched and non-monotonic traces are refused rather than silently paired', () => {
  for (const [writes, receives] of [
    [null, []],
    [[], '[]'],
    [[{offeredAt: 1}], []],
    [[{offeredAt: 1}, {offeredAt: 2}], [2, Number.NaN]],
    [[{offeredAt: 1}, {offeredAt: 2}], [2, Number.POSITIVE_INFINITY]],
    [[{offeredAt: 4}, {offeredAt: 3}], [5, 6]],
    [[{offeredAt: 1}, {offeredAt: 2}], [8, 7]],
    [[{offeredAt: 10}], [9]],
    [[{offeredAt: 10, callbackAt: 9}], [12]],
    [[{offeredAt: 10, callbackAt: Infinity}], [12]],
    [[{offeredAt: 10, backpressured: 'true'}], [12]],
    [Array(4097).fill({offeredAt: 1}), Array(4097).fill(2)],
  ]) {
    assert.throws(() => summarizePairedTiming(writes, receives));
  }
});

test('unrounded threshold is strict and empty, one-frame and tied receipts create no false gaps', () => {
  for (const [writes, receives] of [[[], []], [[{offeredAt: 10}], [10]]]) {
    const result = summarizePairedTiming(writes, receives);
    assert.equal(result.snapshots, receives.length);
    assert.equal(result.maxReceiveGapMs, null);
    assert.equal(result.maxOfferGapMs, null);
    assert.equal(result.longestLateGap, null);
  }
  const tied = summarizePairedTiming([{offeredAt: 10}, {offeredAt: 10}], [11, 11]);
  assert.equal(tied.maxReceiveGapMs, 0);
  assert.equal(tied.maxOfferGapMs, 0);
  assert.equal(tied.lateReceiveCount, 0);
  const outlier = summarizePairedTiming([{offeredAt: 0}, {offeredAt: 120}], [0, 120.04]);
  assert.equal(outlier.lateReceiveCount, 1);
  assert.equal(outlier.senderGapCount, 0, 'exact 120 ms sender gap is not above threshold');
  assert.equal(outlier.postOfferSpreadCount, 1);
  assert.equal(outlier.longestLateGap.receiveGapMs, 120, 'display rounding follows classification');
  assert.equal(outlier.longestLateGap.writeCallbackAfterOfferMs, null);
});
