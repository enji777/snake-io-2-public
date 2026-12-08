import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTrainingLesson } from '../public/training-lesson.js';

const base={
 round:1,phase:'active',alive:true,ack:1,turn:0,heading:0,score:0,boost:false,
};
const frame=(x,changes={})=>x.observe({...base,...changes});
const armed=()=>{const x=makeTrainingLesson();x.start();frame(x);return x;};
const turned=x=>{
 x.markTurn({seq:2,angle:1});
 frame(x,{ack:2,turn:1,heading:.1});
 assert.equal(x.step(),'food');
};

test('a lesson runs only when explicitly armed and can be skipped or stopped',()=>{
 const x=makeTrainingLesson();
 frame(x);
 x.markTurn({seq:2,angle:1});
 frame(x,{ack:2,turn:1,heading:.5,score:3,boost:true});
 assert.equal(x.step(),null);
 x.start();
 assert.equal(x.step(),'turn');
 x.finish();
 assert.equal(x.step(),'turn');
 x.skip();
 frame(x);
 frame(x,{ack:3,turn:1,heading:.5,score:3,boost:true});
 assert.equal(x.step(),null);
 x.start();
 assert.equal(x.step(),'turn');
 x.stop();
 assert.equal(x.step(),null);
});

test('turn needs an authored request, matching accepted target and actual directional steering',()=>{
 const x=armed();
 frame(x,{heading:.08,ack:2,turn:1});
 assert.equal(x.step(),'turn'); // Server/initial movement alone.
 x.markTurn({seq:2,angle:1});
 frame(x,{heading:.14,ack:2,turn:1});
 assert.equal(x.step(),'turn'); // Input was already accepted before the mark.
 x.markTurn({seq:3,angle:1});
 frame(x,{heading:.14,ack:3,turn:1});
 assert.equal(x.step(),'turn'); // Accepted desired direction without actual motion.
 frame(x,{heading:.05,ack:3,turn:1});
 assert.equal(x.step(),'turn'); // Real motion away from target.
 frame(x,{heading:.23,ack:4,turn:.3});
 assert.equal(x.step(),'turn'); // Movement for a different accepted target.
 frame(x,{heading:.29,ack:4,turn:1});
 assert.equal(x.step(),'food'); // Later accepted packet carries the marked target.
});

test('turn handles wrapped headings and repeated marked targets without losing its movement baseline',()=>{
 const x=makeTrainingLesson();x.start();
 frame(x,{turn:3.1,heading:3.1});
 x.markTurn({seq:2,angle:-2.95});
 frame(x,{ack:2,turn:-2.95,heading:3.12});
 x.markTurn({seq:3,angle:-2.95});
 frame(x,{ack:3,turn:-2.95,heading:-3.10});
 assert.equal(x.step(),'food');
});

test('other observations cannot advance more than one step and hazards stay informational',()=>{
 const x=armed();
 x.markTurn({seq:2,angle:1});
 const burst={ack:2,turn:1,heading:.1,score:3,boost:true};
 frame(x,burst);assert.equal(x.step(),'food');
 frame(x,burst);assert.equal(x.step(),'food'); // Duplicate same observation.
 frame(x,{...burst,score:4});assert.equal(x.step(),'boost');
 frame(x,{...burst,score:4});assert.equal(x.step(),'boost'); // Held pre-existing boost.
 frame(x,{...burst,score:4,boost:false});assert.equal(x.step(),'boost');
 x.markBoost({seq:3,boost:true});
 frame(x,{...burst,ack:3,score:4,boost:true});assert.equal(x.step(),'boost');assert.equal(x.boostHeld(),true);
 x.markBoost({seq:4,boost:false});
 frame(x,{...burst,ack:3,score:4,boost:false});assert.equal(x.step(),'boost');
 frame(x,{...burst,ack:4,score:4,boost:false});assert.equal(x.step(),'hazard');
 frame(x,{...burst,score:4,alive:false});assert.equal(x.step(),'hazard');
 x.finish();assert.equal(x.step(),null);
});

test('interruption discards in-flight turn and rebaselines food and boost without changing stage',()=>{
 const x=armed();
 x.markTurn({seq:2,angle:1});
 x.interrupt();
 frame(x,{ack:2,turn:1,heading:.4,score:3,boost:true});
 assert.equal(x.step(),'turn');
 x.markTurn({seq:3,angle:1.6});
 frame(x,{ack:3,turn:1.6,heading:.5,score:3,boost:true});
 assert.equal(x.step(),'food');
 x.interrupt();
 frame(x,{ack:3,turn:1.6,heading:.5,score:7,boost:true});
 assert.equal(x.step(),'food');
 frame(x,{ack:3,turn:1.6,heading:.6,score:8,boost:false});
 assert.equal(x.step(),'boost');
 x.interrupt();
 frame(x,{ack:4,turn:1.6,heading:.8,score:9,boost:true});
 assert.equal(x.step(),'boost');
 frame(x,{ack:5,turn:1.6,heading:.9,score:9,boost:false});
 x.markBoost({seq:6,boost:true});
 frame(x,{ack:6,turn:1.6,heading:1,score:9,boost:true});
 assert.equal(x.step(),'boost');
 x.interrupt();
 frame(x,{ack:7,turn:1.6,heading:1,score:9,boost:false});
 assert.equal(x.step(),'boost');assert.equal(x.boostHeld(),false);
 x.markBoost({seq:8,boost:true});x.markBoost({seq:9,boost:false});
 frame(x,{ack:9,turn:1.6,heading:1,score:9,boost:false}); // Press was not visible in authority.
 assert.equal(x.step(),'boost');
 x.markBoost({seq:10,boost:true});
 frame(x,{ack:10,turn:1.6,heading:1,score:9,boost:true});
 x.markBoost({seq:11,boost:false});
 frame(x,{ack:11,turn:1.6,heading:1,score:9,boost:false});
 assert.equal(x.step(),'hazard');
});

test('round, non-active phase, death and stale observations never bridge state changes',()=>{
 const x=armed();turned(x);
 frame(x,{ack:3,turn:1,heading:.3,score:8,phase:'finished'});
 frame(x,{ack:4,turn:1,heading:.4,score:9}); // Stale active frame from finished round.
 assert.equal(x.step(),'food');
 frame(x,{round:2,phase:'countdown',ack:0,score:0});
 frame(x,{round:2,ack:0,score:3});
 frame(x,{round:1,ack:8,score:7});
 assert.equal(x.step(),'food');
 frame(x,{round:2,ack:1,alive:false,score:5});
 frame(x,{round:2,ack:2,score:6});
 assert.equal(x.step(),'food'); // New life primes a baseline.
 frame(x,{round:2,ack:3,score:7});
 assert.equal(x.step(),'boost');
 frame(x,{round:2,ack:2,score:7,boost:true}); // Regressing acknowledgement.
 frame(x,{round:2,ack:3,score:6,boost:true}); // Regressing score.
 assert.equal(x.step(),'boost');
 frame(x,{round:3,ack:0,score:6,boost:true});
 assert.equal(x.step(),'boost');
 x.skip();
 assert.equal(x.step(),null);
});

test('bad own-player signals cannot complete a step or carry a baseline',()=>{
 const x=armed();turned(x);
 frame(x,{score:'2',ack:3});
 frame(x,{score:4,ack:4});
 assert.equal(x.step(),'food');
 frame(x,{score:5,ack:4});
 assert.equal(x.step(),'boost');
 frame(x,{score:5,ack:4,boost:'true'});
 frame(x,{score:5,ack:4,boost:true});
 assert.equal(x.step(),'boost');
});
