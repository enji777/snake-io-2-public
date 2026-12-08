import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeReceivedSnapshotMeter,ssePacketBodyBytes,percentile} from './received-traffic.mjs';

test('recipient body meter counts UTF-8 once and does not pool clients or omit a zero interval',()=>{
 assert.equal(ssePacketBodyBytes('данные 食'),18);
 const m=makeReceivedSnapshotMeter();
 const row=(at,phase='active',bytes=500)=>m.record({wave:1,phase,at,bytes});
 row(20,'countdown',90000);
 row(100);row(700);row(2200,'active',700);
 row(3250,'active',900);
 assert.throws(()=>m.report(),{message:'owned_traffic_incomplete_wave'});
 row(3400,'finished',90000);
 assert.deepEqual(m.report(),[{wave:1,bytesPerSecond:[1000,0,700],activeSnapshotCount:4,frameP50:500,frameP95:900}]);
 assert.equal(percentile(m.report()[0].bytesPerSecond,.95),1000);
 assert.equal(percentile([],.95),null);
});
