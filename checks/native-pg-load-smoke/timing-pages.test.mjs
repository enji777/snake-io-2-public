import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeOwnedTimingRing} from '../../online/owned-timing.mjs';
import {makeTimingPageCollector} from './timing-pages.mjs';

const sample=n=>[40000*n,50,100,10,20,30,n%3?16:0,n%3?128:0];
const drain=(ring,collector)=>{
 let page;
 do{page=ring.take(7);collector.append(page);}while(page.remaining);
 return page.lastProduced;
};

test('hour and two-hour sized synthetic row counts cross repeated physical ring wraps with no gap',()=>{
 const ring=makeOwnedTimingRing(24),collector=makeTimingPageCollector({maxRows:180000});
 for(let n=1;n<=180000;n++){
  ring.record(sample(n));
  if(n%22===0)drain(ring,collector);
 }
 const terminal=drain(ring,collector);
 const report=collector.finish(terminal);
 assert.equal(report.lastProduced,180000);
 assert.equal(report.samples.length,180000);
 assert.equal(report.dropped,0);
 assert.ok(report.pages>10_000);
 assert.deepEqual(report.samples[89999],[90000,...sample(90000)]);
 assert.deepEqual(report.samples.at(-1),[180000,...sample(180000)]);
 assert.throws(()=>collector.append(ring.take()),{message:'owned_timing_already_closed'});
});

test('missing, overwritten, duplicate, reordered and unflushed pages cannot verify',()=>{
 const setup=()=>{
  const ring=makeOwnedTimingRing(8);
  for(let n=1;n<=8;n++)ring.record(sample(n));
  return ring;
 };
 let ring=setup(), c=makeTimingPageCollector();
 ring.take(3);
 assert.throws(()=>c.append(ring.take(3)),{message:'owned_timing_missed_batch'});
 assert.throws(()=>c.finish(8),{message:'owned_timing_unflushed_final'});
 ring=setup();c=makeTimingPageCollector();ring.record(sample(9));
 assert.throws(()=>c.append(ring.take()),{message:'owned_timing_dropped_samples'});
 ring=setup();c=makeTimingPageCollector();const first=ring.take(4);c.append(first);
 assert.throws(()=>c.append(first),{message:'owned_timing_missed_batch'});
 ring=setup();c=makeTimingPageCollector();c.append(ring.take(4));
 assert.throws(()=>c.finish(8),{message:'owned_timing_unflushed_final'});
 ring=setup();c=makeTimingPageCollector();const reversed=ring.take();reversed.samples.reverse();
 assert.throws(()=>c.append(reversed),{message:'owned_timing_bad_ordinal_or_sample'});
 ring=setup();c=makeTimingPageCollector({maxRows:7});
 assert.throws(()=>c.append(ring.take()),{message:'owned_timing_trace_cap'});
});
