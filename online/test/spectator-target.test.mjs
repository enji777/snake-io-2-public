import {test} from 'node:test';
import assert from 'node:assert/strict';
import {nextSpectator,previousSpectator,pickSpectator} from '../public/motion.js';

test('spectator view keeps its live target and prefers living people after replacement',()=>{
 const bob={id:'bob',alive:true,x:10,y:15,score:4},amy={...bob,id:'amy'};
 const bot={...bob,id:'bot',bot:true,score:99};
 assert.equal(pickSpectator([bot,bob,amy],null),amy);
 assert.equal(pickSpectator([bot,bob,amy],bob.id),bob);
 assert.equal(pickSpectator([{...bob,alive:false},bot,amy],bob.id),amy);
 assert.equal(pickSpectator([bot,{...amy,x:NaN}],amy.id),bot);
 assert.equal(pickSpectator([{...bob,alive:false}],bob.id),null);
 assert.equal(pickSpectator(undefined,bob.id),null);
});

test('manual spectator cycling uses stable IDs, skips dead/invalid views and wraps',()=>{
 const a={id:'a',alive:true,x:10,y:15,score:99};
 const c={id:'c',alive:true,x:10,y:15,score:0};
 const e={id:'e',alive:true,x:10,y:15,score:12};
 const candidates=[e,a,{id:'b',alive:false,x:0,y:0},{id:'d',alive:true,x:NaN,y:0},c];
 assert.equal(nextSpectator(candidates,'a'),c);
 assert.equal(nextSpectator([...candidates].reverse(),'c'),e);
 assert.equal(nextSpectator(candidates,'e'),a);
 assert.equal(nextSpectator([a],'a'),null);
 assert.equal(nextSpectator(null,'a'),null);
 assert.equal(previousSpectator(candidates,'a'),e);
 assert.equal(previousSpectator([...candidates].reverse(),'c'),a);
 assert.equal(previousSpectator(candidates,'e'),c);
 assert.equal(previousSpectator([a],'a'),null);
});
