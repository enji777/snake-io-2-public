import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeSnapshotCadence} from '../public/recovery.js';

test('sustained sparse snapshots warn; one slow update or a burst cannot assert recovery',()=>{
 const cadence=makeSnapshotCadence();
 assert.equal(cadence.observe(0,0),false);
 assert.equal(cadence.observe(1,40),false);
 assert.equal(cadence.observe(5,200),false);
 assert.equal(cadence.observe(9,360),false);
 assert.equal(cadence.observe(13,520),true);
 assert.equal(cadence.observe(13,1000),true);
 for(let i=1;i<=16;i++)assert.equal(cadence.observe(13+i,520+i),true);
 for(let i=1;i<=17;i++)assert.equal(cadence.observe(29+i,536+i*40),true);
 assert.equal(cadence.observe(47,1256),false);
 cadence.reset();
 assert.equal(cadence.observe(100,3000),false);
 assert.equal(cadence.observe(130,4200),false);
 assert.equal(cadence.observe(134,4360),false);
 assert.equal(cadence.observe(138,4520),false);
 assert.equal(cadence.observe(142,4680),true);
 assert.equal(cadence.observe(1,4720),false);
});

test('casual variation and infrequent hitches do not show a sparse update warning',()=>{
 const cadence=makeSnapshotCadence();
 let at=100;
 for(let i=0;i<120;i++){
  at+=i%36===0?175:i%6===0?80:40;
  assert.equal(cadence.observe(i,at),false);
 }
});
