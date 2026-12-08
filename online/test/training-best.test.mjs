import {test} from 'node:test';
import assert from 'node:assert/strict';
import {trainingScoreForFinal,mergeTrainingBest} from '../public/motion.js';

const seat={id:'player',mode:'timed',training:true,arena:'night'};
const score={id:seat.id,score:7};
const round={number:1,phase:'finished',training:true,cause:'time',ranking:[score]};

test('a personal best can be based only on the owned ordinary training final',()=>{
 assert.equal(trainingScoreForFinal(round,seat,'night'),7);
 assert.equal(trainingScoreForFinal({...round,ranking:[{...score,score:0}]},seat,'night'),0);
 for(const otherSeat of [{...seat,training:false},{...seat,wideTraining:true},{...seat,quick:true},
   {...seat,mode:'sandbox'},{...seat,id:undefined},{...seat,arena:'ice'}])
  assert.equal(trainingScoreForFinal(round,otherSeat,'night'),null);
 for(const otherRound of [{...round,phase:'active'},{...round,training:false},{...round,cause:'unknown'},
   {...round,ranking:[score,score]},{...round,ranking:[{...score,disconnectReason:'disconnect_timeout'}]},
   {...round,ranking:[{...score,score:7.5}]},{...round,ranking:[{...score,bot:true}]},
   {...round,lobby:{queued:['player']}},{...round,lobby:{queued:{}}}])
  assert.equal(trainingScoreForFinal(otherRound,seat,'night'),null);
});

test('practice storage keeps the larger valid result per arena and discards metadata',()=>{
 assert.deepEqual(mergeTrainingBest({night:4},{night:1,ice:7,nick:'private',token:'ignore'}),{night:4,ice:7});
 assert.deepEqual(mergeTrainingBest({ice:0},{night:'20',ice:Infinity}),{});
 assert.deepEqual(mergeTrainingBest({night:2,ice:3},{night:8,ice:2}),{night:8,ice:3});
});
