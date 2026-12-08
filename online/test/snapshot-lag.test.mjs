import test from 'node:test';
import assert from 'node:assert/strict';
import {makeSnapshotLag} from '../public/recovery.js';
test('fixed age and a brief jitter burst do not warn without sustained relative lag',()=>{
 const lag=makeSnapshotLag();
 for(let i=0;i<80;i++)assert.equal(lag.observe(i,3200+i*40+(i%3)*17),false,'absolute initial offset is unknown');
 assert.equal(lag.observe(80,3200+80*40+500),false,'single jump is not sustained');
 assert.equal(lag.observe(97,3200+97*40+30),false,'catch-up re-arms without a warning');
});
test('lag warns with ongoing playable updates and clears after sustained catch-up without input',()=>{
 const lag=makeSnapshotLag();
 lag.observe(0,0);
 assert.equal(lag.observe(1,600),false);
 assert.equal(lag.observe(6,940),false);
 assert.equal(lag.observe(9,1130),true);
 assert.equal(lag.observe(28,1140),true,'first fresh sample is not yet a recovery');
 assert.equal(lag.observe(34,1360),true);
 assert.equal(lag.observe(43,1730),false);
});
test('backward tick/new stream resets; duplicate, invalid and reversed-time observations cannot change state',()=>{
 const lag=makeSnapshotLag();lag.observe(100,50);
 lag.observe(101,640);assert.equal(lag.observe(102,1200),true);
 assert.equal(lag.observe(102,50000),true);
 assert.equal(lag.observe(103,Number.NaN),true);
 assert.equal(lag.observe(103,1190),true);
 assert.equal(lag.observe(-1,1210),true);
 assert.equal(lag.observe(0,1250),false);
 assert.equal(lag.observe(1,1300),false);
 assert.equal(lag.reset(),false);
 assert.equal(lag.observe(200,20),false);
});

test('one-minute fractional timer drift does not mimic a queue, confirmed delay persists at fixed age',()=>{
 const lag=makeSnapshotLag();
 for(let i=0;i<2000;i++)assert.equal(lag.observe(i,i*40.7),false);
 const x=makeSnapshotLag();
 x.observe(0,0);x.observe(1,650);assert.equal(x.observe(8,1190),true);
 for(let i=9;i<400;i++)assert.equal(x.observe(i,870+i*40),true);
});
