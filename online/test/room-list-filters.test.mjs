import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
const js=await readFile(new URL('../public/client.js',import.meta.url),'utf8');
const {roomDirectorySearchKey:normalize,matchesRoomFilter:matches,normalizeRoomDirectory}=runInNewContext(
 js.slice(js.indexOf('function roomDirectorySearchKey('),js.indexOf('// A catalogue selection'))+
 '\n({roomDirectorySearchKey,matchesRoomFilter,normalizeRoomDirectory})');
const open={code:'MAC222',name:'Ёлки на льду',host:'Игрок',phase:'joinable',players:1,capacity:8,locked:false};

test('room search recognizes a title, host or code and combines with access filters',()=>{
 for(const term of ['елки',' ЁЛКИ ', 'игрок','mac222'])assert.equal(matches(open,normalize(term),'open'),true);
 assert.equal(matches(open,normalize('ночь'),'all'),false);
 assert.equal(matches({...open,locked:true},normalize('игр'),'seats'),true);
 assert.equal(matches({...open,locked:true},normalize('игр'),'open'),false);
 assert.equal(matches({...open,name:undefined},normalize('игрок'),'open'),true);
});

test('immediate admission filters exclude full rooms and next round queues',()=>{
 for(const row of [{...open,phase:'busy',canQueueNext:true},{...open,phase:'full'}, {...open,players:8}]){
  assert.equal(matches(row,'','all'),true);
  assert.equal(matches(row,'','seats'),false);
  assert.equal(matches(row,'','open'),false);
 }
});

test('mode and arena combine with search, availability and password protection',()=>{
 const ice={...open,mode:'timed',arena:'ice'};
 const night={...open,mode:'sandbox',arena:'night',locked:true};
 assert.equal(matches(ice,'елки','open','timed','ice'),true);
 assert.equal(matches(ice,'елки','open','sandbox','ice'),false);
 assert.equal(matches(ice,'елки','open','timed','night'),false);
 assert.equal(matches(night,'игрок','seats','sandbox','night'),true);
 assert.equal(matches(night,'игрок','open','sandbox','night'),false);
 assert.equal(matches({...ice,phase:'busy',canQueueNext:true},'','seats','timed','ice'),false);
 assert.equal(matches(night,'not a match','all','sandbox','night'),false);
 assert.equal(matches(night,'','all','all','all'),true);
});

test('next round filter only shows a timed queue with a free seat',()=>{
 const next={...open,mode:'timed',arena:'ice',phase:'busy',canQueueNext:true};
 assert.equal(matches(next,'','next'),true);
 assert.equal(matches({...next,locked:true},'елки','next','timed','ice'),true);
 for(const row of [{...next,mode:'sandbox'},{...next,players:8},{...next,phase:'full'},
   {...next,phase:'joinable'},{...next,canQueueNext:false},{...next,canQueueNext:undefined}]){
  assert.equal(matches(row,'','next'),false);
 }
 assert.equal(matches(next,'','seats'),false);
 assert.equal(matches(next,'','open'),false);
 assert.equal(matches(next,'','next','timed','night'),false);
});

test('duplicate room codes stay unresolved even if a third conflicting copy follows',()=>{
 const a={...open,code:'ABC234'},b={...open,code:'BCD345'},c={...open,code:'CDE456'};
 const usable=r=>typeof r?.code==='string';
 const clean=normalizeRoomDirectory([a,b,c],usable);
 assert.deepEqual(Array.from(clean.rows),[a,b,c]);
 assert.equal(clean.partial,false);
 const messy=normalizeRoomDirectory([a,b,{...a,locked:true},null,c,{...a,phase:'full'}],usable);
 assert.deepEqual(Array.from(messy.rows),[b,c]);
 assert.equal(messy.partial,true);
});

test('password-only availability preserves title, arena and mode filters',()=>{
 const locked={...open,mode:'timed',arena:'ice',locked:true};
 assert.equal(matches(locked,'елки','locked','timed','ice'),true);
 for(const row of [{...locked,locked:false},{...locked,phase:'busy',canQueueNext:true},{...locked,players:locked.capacity}]){
  assert.equal(matches(row,'елки','locked','timed','ice'),false);
 }
 assert.equal(matches(locked,'другая','locked','timed','ice'),false);
 assert.equal(matches(locked,'елки','locked','sandbox','ice'),false);
 assert.equal(matches(locked,'елки','locked','timed','night'),false);
});

test('running filter separates known countdown and settlement from play, without losing the next-round queue',()=>{
 const base={...open,mode:'timed',arena:'ice',phase:'busy',canQueueNext:true};
 assert.equal(matches(base,'елки','busy','timed','ice'),true,'legacy busy remains visible');
 assert.equal(matches({...base,roundStage:'playing'},'елки','busy','timed','ice'),true);
 for(const roundStage of ['starting','finishing']){
  const row={...base,roundStage};
  assert.equal(matches(row,'елки','busy','timed','ice'),false);
  assert.equal(matches(row,'елки','all','timed','ice'),true);
  assert.equal(matches(row,'елки','next','timed','ice'),true);
 }
 assert.equal(matches({...base,phase:'joinable',roundStage:'playing'},'','busy'),false);
});
