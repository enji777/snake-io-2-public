import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const js=readFileSync(new URL('../public/client.js',import.meta.url),'utf8');
const {observeEndlessBest,endlessDefeatStats}=runInNewContext(
 js.slice(js.indexOf('const endlessAttemptScores='),js.indexOf('function overlay('))+
 '\n({observeEndlessBest,endlessDefeatStats})'
);
const v2={rules:'v2'},seat={id:'me',mode:'sandbox'};
const snake=(score,kills,alive)=>({id:'me',score,kills,alive,...(!alive?{defeat:'wall'}:{})});
const stats=(frame,seat,own)=>{
 const result=endlessDefeatStats(frame,seat,own);
 return result&&Array.from(result);
};
test('Endless recap uses the confirmed defeat and a best that stays with the current seat',()=>{
 observeEndlessBest(v2,seat,snake(33,2,true));
 assert.equal(stats(v2,seat,snake(33,2,true)),null);
 assert.deepEqual(stats(v2,seat,snake(19,2,false)),[19,2,33]);
 observeEndlessBest(v2,seat,snake(31,1,false));
 assert.deepEqual(stats(v2,seat,snake(31,1,false)),[31,1,33]);
 const other={...seat};
 assert.deepEqual(stats(v2,other,snake(8,0,false)),[8,0,8]);
 assert.deepEqual(stats(v2,seat,snake(40,1,false)),[40,1,40]);
});
test('recap does not attach to classic, waiting spawn, another seat or a timed/Quick/training round',()=>{
 const own=snake(21,3,false);
 assert.equal(stats({},seat,own),null);
 assert.equal(stats(v2,seat,{...own,spawnPending:true}),null);
 assert.equal(stats(v2,seat,{...own,defeat:undefined}),null);
 assert.equal(stats(v2,seat,{...own,id:'other'}),null);
 assert.equal(stats(v2,seat,{...own,score:-1}),null);
 for(const other of [{...seat,mode:'timed'},{...seat,quick:true},{...seat,training:true}]){
  assert.equal(stats(v2,other,own),null);
 }
 assert.equal(stats({...v2,round:{phase:'active'}},seat,own),null);
});
