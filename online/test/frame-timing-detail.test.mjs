import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeFrameTimingMeter} from '../public/motion.js';

test('3s timing reports the measured p95 rather than dividing total by frame count',()=>{
 const meter=makeFrameTimingMeter();
 let now=0;
 assert.equal(meter.sample(now),null);
 for(let i=0;i<140;i++)assert.equal(meter.sample(now+=16.5),undefined);
 for(let i=0;i<22;i++)assert.equal(meter.sample(now+=30),undefined);
 assert.deepEqual(meter.sample(now+=30),{p50:17,p95:30,p99:30,max:30,over50:0,intervals:163,fps:54,between7And10:0,between15And19:140});
 assert.equal(now,3000);
 assert.equal(meter.sample(now),undefined);
});

test('the meter does not mix timestamp gaps, old windows or invalid samples',()=>{
 const meter=makeFrameTimingMeter();
 assert.equal(meter.sample(0),null);
 assert.equal(meter.sample(16),undefined);
 assert.deepEqual(meter.sample(800),{pauseMs:784});
 assert.equal(meter.sample(NaN),null);
 assert.equal(meter.sample(825),null);
 assert.equal(meter.sample(836),undefined);
 meter.reset();
 assert.equal(meter.sample(846),null);
 for(let i=1;i<200;i++)assert.equal(meter.sample(846+i*15),undefined);
 assert.deepEqual(meter.sample(3846),{p50:15,p95:15,p99:15,max:15,over50:0,intervals:200,fps:67,between7And10:0,between15And19:200});
});

test('stable browser cadence can have a long foreground interval without changing p95',()=>{
 const meter=makeFrameTimingMeter();
 let now=0;
 assert.equal(meter.sample(now),null);
 for(const gap of [51,100])assert.equal(meter.sample(now+=gap),undefined);
 for(let i=0;i<356;i++)assert.equal(meter.sample(now+=8),undefined);
 assert.deepEqual(meter.sample(now+=8),{p50:8,p95:8,p99:8,max:100,over50:2,intervals:359,fps:119,between7And10:357,between15And19:0});
 assert.deepEqual(meter.sample(now+700),{pauseMs:700});
 meter.reset();
 assert.equal(meter.sample(now+8000),null,'after visibility or geometry reset an old timestamp cannot count');
});


test('cadence buckets use inclusive endpoints and unrounded measured intervals',()=>{
 const meter=makeFrameTimingMeter();
 let now=0;
 meter.sample(now);
 const sequence=[6.5,7,10,10.5,14.5,15,19,19.5];
 for(const step of sequence)assert.equal(meter.sample(now+=step),undefined);
 while(now+40<3000)assert.equal(meter.sample(now+=40),undefined);
 const result=meter.sample(now+40);
 assert.equal(result.between7And10,2);
 assert.equal(result.between15And19,2);
 assert.ok(result.intervals>4);
});
