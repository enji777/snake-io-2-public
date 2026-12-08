import test from 'node:test';
import assert from 'node:assert/strict';
import {cupRoundWindow,cupRoundMayStart} from './clan-cup-window.mjs';

test('seeded semifinals close exactly at their common deadline, with no new window for a replay',()=>{
 const a=cupRoundWindow(1,{seededAt:1000});
 assert.deepEqual(a,{opensAt:1000,deadlineAt:86_401_000});
 assert.deepEqual(cupRoundWindow(2,{seededAt:1000,semifinalWins:[2000]}),a);
 assert.equal(cupRoundMayStart(a,999),false);
 assert.equal(cupRoundMayStart(a,1000),true);
 assert.equal(cupRoundMayStart(a,a.deadlineAt-1),true);
 assert.equal(cupRoundMayStart(a,a.deadlineAt),false);
});
test('final opens only after both verified wins and gets a distinct window',()=>{
 const seededAt=1000;
 assert.equal(cupRoundWindow(3,{seededAt,semifinalWins:[2000,null]}),null);
 const final=cupRoundWindow(3,{seededAt,semifinalWins:[4000,3000]});
 assert.deepEqual(final,{opensAt:4000,deadlineAt:86_404_000});
 assert.equal(cupRoundMayStart(final,3999),false);
 assert.equal(cupRoundMayStart(final,4000),true);
 assert.throws(()=>cupRoundWindow(3,{seededAt,semifinalWins:[999,4000]}),/invalid_cup_window_source/);
});
