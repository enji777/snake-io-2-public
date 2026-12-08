import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeTrainingAckMeter} from '../public/motion.js';

test('training input ACK recent timing ignores absent and out-of-scope samples',()=>{
 const meter=makeTrainingAckMeter();
 for(const ms of [NaN,-1,Infinity,5000,9000,'15',null])meter.observe(ms);
 assert.equal(meter.summary(),null);
 for(const ms of [110.2,0,25.3,18.3,700.1])meter.observe(ms);
 assert.deepEqual(meter.summary(),{count:5,p50:26,p95:701,max:701});
 meter.reset();
 assert.equal(meter.summary(),null);
 meter.observe(12.1);
 assert.deepEqual(meter.summary(),{count:1,p50:13,p95:13,max:13});
});

test('training input ACK meter drops oldest confirmations rather than leaking sessions',()=>{
 const meter=makeTrainingAckMeter();
 meter.observe(999);
 for(let i=1;i<=128;i++)meter.observe(i);
 assert.deepEqual(meter.summary(),{count:128,p50:64,p95:122,max:128});
});
