import test from 'node:test';
import assert from 'node:assert/strict';
import {makeOwnedTimingRing} from '../owned-timing.mjs';
import {makeServer,takeOwnedTimingDiagnostics} from '../server.mjs';

test('owned timing ring is bounded, chronological, explicit on loss and drains once',()=>{
 const ring=makeOwnedTimingRing(2);
 const one=[1,0,13,5,4,3,1,2],two=[2,2,26,10,8,6,2,4],three=[3,0,26,10,8,6,2,4];
 ring.record(one);ring.record(two);ring.record(three);
 three[0]=99;
 assert.deepEqual(ring.take(1),{dropped:1,remaining:1,lastProduced:3,samples:[[2,...two]]});
 assert.deepEqual(ring.take(1),{dropped:0,remaining:0,lastProduced:3,samples:[[3,3,0,26,10,8,6,2,4]]});
 assert.deepEqual(ring.take(),{dropped:0,remaining:0,lastProduced:3,samples:[]});
 assert.throws(()=>ring.record([1,0,0,0,0,0,0,NaN]),{message:'owned_timing_row'});
 assert.throws(()=>ring.record([1,0,0,0,0,0,0,0,'extra']),{message:'owned_timing_row'});
 assert.throws(()=>ring.take(257),{message:'owned_timing_page_size'});
});
test('standard app has no timing accessor despite an untrusted plain config flag',async()=>{
 const app=makeServer({timingFixture:true},{timingFixture:true});
 assert.equal(takeOwnedTimingDiagnostics(app),null);
 await app.stop();
});
