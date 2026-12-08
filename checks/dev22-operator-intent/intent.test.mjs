import test from 'node:test';
import assert from 'node:assert/strict';
import {makeIntentModel} from './intent.mjs';

const actor=(id,...scopes)=>({id,scopes:new Set(scopes)});
const ops=actor('confirm-a','retry:prepare','retry:confirm'),ops2=actor('confirm-b','retry:prepare','retry:confirm');
const reader=actor('reader','retry:read'),permitOnly=actor('prepare','retry:prepare');
const square={event:'fixture-a',generation:12},other={event:'fixture-b',generation:12};
const fixture=()=>{let t=1000,g=12;
 const model=makeIntentModel({now:()=>t,epoch:event=>event==='fixture-a'?g:12,ttlMs:3000});
 return {model,tick:()=>{t+=3000;},reblock:()=>{g++;}};
};
const confirmInput=({event,generation,nonce})=>({event,generation,nonce});
const reject=(fn,status,message)=>assert.throws(fn,{status,message});
test('exact event, exact generation, exact authenticated session',()=>{
 const {model}=fixture(), intent=confirmInput(model.prepare(ops,square));
 reject(()=>model.confirm(ops,{...intent,event:other.event}),409,'fixture_intent_mismatch');
 reject(()=>model.confirm(ops,{...intent,generation:13}),409,'fixture_intent_mismatch');
 reject(()=>model.confirm(ops2,intent),409,'fixture_intent_mismatch');
 reject(()=>model.confirm(ops,{...intent,extra:'no'}),400,'invalid_fixture_confirmation');
 assert.equal(model.lookup(reader,square).state,'unknown');
 assert.equal(model.confirm(ops,intent).state,'accepted');
 assert.equal(model.lookup(reader,other).state,'unknown');
 assert.equal(model.lookup(reader,square).state,'accepted');
});
test('real scope distinction; login alone and reader cannot record an acceptance',()=>{
 const {model}=fixture();
 reject(()=>model.prepare(null,square),401,'operator_login_required');
 reject(()=>model.prepare(reader,square),403,'operator_scope_required');
 reject(()=>model.confirm(reader,{}),403,'operator_scope_required');
 const preview=model.prepare(permitOnly,square);
 reject(()=>model.confirm(permitOnly,confirmInput(preview)),403,'operator_scope_required');
 reject(()=>model.lookup(ops,square),403,'operator_scope_required');
 assert.equal(model.lookup(reader,square).state,'unknown');
});
test('expiration boundary and changed generation cannot create or redirect receipt',()=>{
 const {model,tick,reblock}=fixture();
 const expired=confirmInput(model.prepare(ops,square));
 tick();
 reject(()=>model.confirm(ops,expired),409,'fixture_intent_expired');
 const stale=confirmInput(model.prepare(ops,square));
 reblock();
 reject(()=>model.confirm(ops,stale),409,'stale_fixture_generation');
 reject(()=>model.prepare(ops,square),409,'stale_fixture_generation');
 assert.equal(model.lookup(reader,square).state,'unknown');
 assert.equal(model.lookup(reader,{...square,generation:13}).state,'unknown');
});
test('single confirmation even with a second nonce; fresh readback is inert',()=>{
 const {model,reblock}=fixture(),one=confirmInput(model.prepare(ops,square)),two=confirmInput(model.prepare(ops2,square));
 const expected=model.confirm(ops,one);
 reject(()=>model.confirm(ops,one),409,'fixture_intent_consumed');
 reject(()=>model.confirm(ops2,two),409,'fixture_confirmation_exists');
 assert.strictEqual(model.lookup(reader,square),expected);
 assert.strictEqual(model.lookup(reader,square),expected);
 reblock();
 assert.strictEqual(model.lookup(reader,square),expected);
 assert.equal(model.lookup(reader,{...square,generation:13}).state,'unknown');
});
