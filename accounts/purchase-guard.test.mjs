import test from 'node:test';
import assert from 'node:assert/strict';
import {purchaseExpectations,purchasePriceError} from './purchase-guard.mjs';

test('purchase guard validates each optional confirmation independently without coercion',()=>{
 const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
 assert.equal(purchaseExpectations({},5,fail),undefined);
 assert.equal(purchaseExpectations({expectedAccount:5},5,fail),undefined);
 assert.equal(purchaseExpectations({expectedPrice:0},5,fail),0);
 for(const expectedAccount of [0,null,'5',1.5,-1,Number.MAX_SAFE_INTEGER+1])
  assert.throws(()=>purchaseExpectations({expectedAccount},5,fail),{status:400,message:'invalid_purchase'});
 for(const expectedPrice of [null,'60',1.5,-1,Number.MAX_SAFE_INTEGER+1])
  assert.throws(()=>purchaseExpectations({expectedPrice},5,fail),{status:400,message:'invalid_purchase'});
 assert.throws(()=>purchaseExpectations({expectedAccount:9,expectedPrice:60},5,fail),{status:409,message:'purchase_account_changed'});
});

test('fresh confirmation uses catalog price, but replay uses recorded price',()=>{
 const item={id:'mint',price:60};
 const prior={item:'mint',delta:-55};
 assert.equal(purchasePriceError(60,item,null),null);
 assert.equal(purchasePriceError(55,item,null),'price_changed');
 assert.equal(purchasePriceError(55,item,prior),null);
 assert.equal(purchasePriceError(60,item,prior),'purchase_key_conflict');
 assert.equal(purchasePriceError(55,{...item,id:'sunset'},prior),'purchase_key_conflict');
 assert.equal(purchasePriceError(undefined,item,prior),null);
});
