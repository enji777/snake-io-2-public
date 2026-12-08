import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {CATALOG} from '../online/public/skins.js';

const source=await readFile(new URL('./panel.js',import.meta.url),'utf8');
const range=source.slice(source.indexOf('function visibleShopItems('),source.indexOf('observeRecoveryPanelIdentity(',source.indexOf('function visibleShopItems(')));
const filter=runInNewContext(range+'\nvisibleShopItems');
const ids=items=>Array.from(items,x=>x.id);
test('shop views are read-only and use confirmed ownership and balance',()=>{
 const owned=Object.freeze(['mint']);
 assert.equal(filter(CATALOG,owned,100,'all'),CATALOG);
 assert.deepEqual(ids(filter(CATALOG,owned,0,'owned')),['mint']);
 assert.deepEqual(ids(filter(CATALOG,owned,90,'affordable')),['lagoon','amber','rose','lime']);
 assert.deepEqual(ids(filter(CATALOG,owned,59,'affordable')),[]);
 assert.deepEqual(ids(filter(CATALOG,[],100,'affordable')),['mint','sunset','lagoon','amber','rose','lime']);
 assert.deepEqual(ids(filter(CATALOG,[],100,'owned')),[]);
});

test('the per-item gap reflects integer price/balance changes and Russian coin labels',()=>{
 const {shortfall,word}=runInNewContext(range+'\n({shortfall:shopCoinsMissing,word:shopCoinWord})');
 assert.deepEqual([100,110,150,180,NaN].map(balance=>shortfall(150,balance)),[50,40,0,0,0]);
 assert.deepEqual([1,2,5,11,14,21,24].map(word),['монета','монеты','монет','монет','монет','монета','монеты']);
});
