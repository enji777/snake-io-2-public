import {test} from 'node:test';
import assert from 'node:assert/strict';
import {streamCanAccept} from '../snapshot-backpressure.mjs';

test('logical backpressure pauses new sends without replacing the existing hard disconnect bound',()=>{
 const response={destroyed:false,writableEnded:false,writableNeedDrain:false,writableLength:0,
  destroys:0,destroy(){this.destroyed=true;this.destroys++;}};
 assert.equal(streamCanAccept(response),true);
 response.writableNeedDrain=true;response.writableLength=20*1024;
 assert.equal(streamCanAccept(response),false);
 assert.equal(response.destroys,0);
 response.writableNeedDrain=false;response.writableLength=0;
 assert.equal(streamCanAccept(response),true);
 response.writableNeedDrain=true;response.writableLength=64*1024+1;
 assert.equal(streamCanAccept(response),false);
 assert.equal(response.destroys,1);
 assert.equal(streamCanAccept(response),false);
 assert.equal(response.destroys,1);
 response.destroyed=false;response.writableEnded=true;response.writableLength=0;
 assert.equal(streamCanAccept(response),false);
});
