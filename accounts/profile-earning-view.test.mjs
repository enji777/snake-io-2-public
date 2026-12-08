import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

const panel=await readFile(new URL('./panel.js',import.meta.url),'utf8');
const markup=await readFile(new URL('./panel.html',import.meta.url),'utf8');
const source=panel.slice(panel.indexOf('function paintEarningGuides('),panel.indexOf('function render() {'));
const demo='profile-earning-demo',release='profile-earning-public',hint='shop-earning-guide';
function testView({omit=[]}={}){
 const nodes=Object.fromEntries([demo,release,hint].filter(id=>!omit.includes(id)).map(id=>[id,{hidden:id!==demo,textContent:''}]));
 const catalog=[{price:75},{price:64},{price:0}];
 const paint=runInNewContext(source+'\npaintEarningGuides',{el:id=>nodes[id]??null,catalog});
 return {nodes,paint};
}
const rules={mode:'timed',maxPerMatch:7,maxPerUtcDay:28};

test('release box and shop use the same validated server-provided limits and clear when identity changes',()=>{
 const {nodes,paint}=testView();
 assert.match(markup,/id="profile-earning-demo"[^<]*>[^<]+тестовых/);
 assert.match(markup,/id="profile-earning-public" hidden/);
 paint({earningRules:rules,inventory:[],balance:0});
 assert.equal(nodes[demo].hidden,true);
 assert.equal(nodes[release].hidden,false);
 assert.match(nodes[release].textContent,/До 7 монет.*до 28 в день по UTC/);
 assert.match(nodes[release].textContent,/до входа в комнату/);
 assert.match(nodes[hint].textContent,/Первый платный облик стоит 64/);
 for(const next of [null,{balance:100}, {earningRules:{...rules,maxPerUtcDay:6}},
                   {earningRules:{...rules,maxPerMatch:'7'}},{earningRules:{...rules,mode:'quick'}}]){
  paint(next);
  assert.equal(nodes[demo].hidden,false);
  assert.deepEqual(nodes[release],{hidden:true,textContent:''});
  assert.deepEqual(nodes[hint],{hidden:true,textContent:''});
  paint({earningRules:rules,inventory:['mint'],balance:100});
  assert.doesNotMatch(nodes[hint].textContent,/Первый платный облик/);
 }
});

test('older page fragments can display available help without a missing-element error',()=>{
 const summaryOnly=testView({omit:[hint]});
 summaryOnly.paint({earningRules:rules});
 assert.match(summaryOnly.nodes[release].textContent,/до 28/);
 const shopOnly=testView({omit:[demo,release]});
 shopOnly.paint({earningRules:rules});
 assert.match(shopOnly.nodes[hint].textContent,/до 28/);
});
