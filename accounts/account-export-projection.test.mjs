import test from 'node:test';
import assert from 'node:assert/strict';
import {makeAccountExportProjector} from './account-export-projection.mjs';

const now=Date.parse('2026-03-01T00:00:25.123Z'), owner='9007199254740991';
const purpose='own-account-export-v1';
const unavailable={message:'account_export_unavailable'};
function fixture({read,clock=()=>now,ownerId=owner}={}){
 const sessionRef=Object.freeze({opaque:true}), proof=Object.freeze({opaque:true});
 const grant={purpose,sessionRef,subject:ownerId,reauthenticatedAt:now-5_000,expiresAt:now+5_000};
 const project=makeAccountExportProjector({now:clock,readGrant:read??(x=>{
  assert.equal(x.purpose,purpose);
  return x.sessionRef===sessionRef&&x.proof===proof?grant:null;
 })});
 const snapshot={
  owner:ownerId,asOf:now-1_000,
  profile:{owner:ownerId,name:'Snake_01',balance:54,equipped:'mint'},
  inventory:[{owner:ownerId,item:'mint'},{owner:ownerId,item:'rose'}],
  history:{coverage:'complete',rows:[
   {owner:ownerId,time:now-60_000,arena:'night',cause:'time',players:8,rank:2,score:23,coins:10,reason:'paid'},
   {owner:ownerId,time:now-100_000,arena:'ice',cause:'eliminated',players:3,rank:null,score:null,coins:0},
  ]},
 };
 const input={sessionRef,proof,snapshot};
 return {project,input,snapshot,grant};
}

test('exports strictly allowlisted owned data, ISO UTC timestamps, version and explicit scope',()=>{
 const x=fixture();
 const output=x.project(x.input);
 assert.deepEqual(output,{
  schema:purpose,version:1,asOf:'2026-03-01T00:00:24.123Z',
  scope:'profile_inventory_settled_matches',
  omitted:['authentication','sessions','recovery','other_players','pending_matches','purchase_transactions'],
  profile:{name:'Snake_01',balance:54,equipped:'mint'},
  inventory:[{item:'mint',name:'Мята'},{item:'rose',name:'Пион'}],
  settledMatchHistory:{coverage:'complete',rows:[
   {finishedAt:'2026-02-28T23:59:25.123Z',arena:'night',cause:'time',players:8,rank:2,score:23,coins:10,rewardStatus:'paid'},
   {finishedAt:'2026-02-28T23:58:45.123Z',arena:'ice',cause:'eliminated',players:3,rank:null,score:null,coins:0},
  ]},
 });
 const printed=JSON.stringify(output);
 assert.equal(printed.includes(owner),false);
 assert.equal(printed.includes('opaque'),false);
 output.profile.balance=0;
 output.inventory[0].name='changed';
 assert.equal(x.snapshot.profile.balance,54);
 assert.equal(x.project(x.input).inventory[0].name,'Мята');
});

test('recent never upgrades to complete; oversized snapshots fail instead of silent truncation',()=>{
 const x=fixture();
 const [example]=x.snapshot.history.rows;
 x.snapshot.history={coverage:'recent',limit:20,rows:[example]};
 assert.deepEqual(x.project(x.input).settledMatchHistory,
  {coverage:'recent',limit:20,rows:[x.project(x.input).settledMatchHistory.rows[0]]});
 x.snapshot.history.rows=[];
 assert.deepEqual(x.project(x.input).settledMatchHistory,{coverage:'recent',limit:20,rows:[]});
 x.snapshot.history.rows=Array(21).fill(example);
 assert.throws(()=>x.project(x.input),unavailable);
 x.snapshot.history={coverage:'complete',rows:Array(100).fill(example)};
 assert.equal(x.project(x.input).settledMatchHistory.rows.length,100);
 x.snapshot.history.rows.push(example);
 assert.throws(()=>x.project(x.input),unavailable);
 x.snapshot.history={coverage:'complete',limit:20,rows:[]};
 assert.throws(()=>x.project(x.input),unavailable);
});

test('requires a current trusted purpose grant tied to this exact authenticated session reference',()=>{
 const x=fixture();
 const run=()=>x.project(x.input);
 const absent=fixture({read:()=>true});
 assert.throws(()=>absent.project(absent.input),unavailable);
 const asyncResult=fixture({read:async()=>({})});
 assert.throws(()=>asyncResult.project(asyncResult.input),unavailable);
 const asyncRejected=fixture({read:async()=>{throw new Error('unexpected async reader');}});
 assert.throws(()=>asyncRejected.project(asyncRejected.input),unavailable);
 const x2=fixture();
 assert.throws(()=>x.project({...x.input,sessionRef:x2.input.sessionRef}),unavailable);
 assert.throws(()=>x.project({...x.input,proof:{opaque:true}}),unavailable);
 for (const [k,v] of [['purpose','delete'],['sessionRef',{}],['subject','01'],['subject','9007199254740992'],
    ['subject',42],['reauthenticatedAt',now+1],['expiresAt',now],['expiresAt',now+310_000]]){
  const before=x.grant[k];x.grant[k]=v;
  assert.throws(run,unavailable);
  x.grant[k]=before;
 }
 assert.equal(x.project(x.input).version,1);
});

test('does not partially export when a nested row belongs to anyone else',()=>{
 const x=fixture();
 for(const target of [x.snapshot,x.snapshot.profile,x.snapshot.inventory[0],x.snapshot.history.rows[0]]){
  target.owner='42';
  assert.throws(()=>x.project(x.input),unavailable);
  target.owner=owner;
 }
 assert.equal(x.project(x.input).inventory.length,2);
});

test('rejects raw SQL/public profiles and unknown fields including secrets or another player object',()=>{
 for (const target of [
  x=>x.snapshot,
  x=>x.snapshot.profile,
  x=>x.snapshot.inventory[0],
  x=>x.snapshot.history.rows[0],
 ]){
  for(const key of ['verifier','session','recoveryCodes','matchId','opponents','email']){
   const x=fixture();
   target(x)[key]='secret_please_do_not_leak';
   assert.throws(()=>x.project(x.input),unavailable);
  }
 }
 const x=fixture();
 let invoked=false;
 Object.defineProperty(x.snapshot.profile,'name',{enumerable:true,get(){invoked=true;return 'Hidden'}});
 assert.throws(()=>x.project(x.input),unavailable);
 assert.equal(invoked,false);
});

test('validates ledger-facing numeric and enum fields without inventing legacy data',()=>{
 const mutate=[
  x=>{x.snapshot.asOf=now-5_001},
  x=>{x.snapshot.asOf=now+1},
  x=>{x.snapshot.profile.balance=-1},
  x=>{x.snapshot.profile.name='outside @domain'},
  x=>{x.snapshot.profile.equipped='nebula'},
  x=>{x.snapshot.inventory.push(x.snapshot.inventory[0])},
  x=>{delete x.snapshot.inventory[0]},
  x=>{x.snapshot.inventory[0].item='constructor'},
  x=>{x.snapshot.history.rows[0].time=now},
  x=>{x.snapshot.history.rows[0].rank=9},
  x=>{x.snapshot.history.rows[0].rank=null},
  x=>{x.snapshot.history.rows[0].coins=-1},
  x=>{x.snapshot.history.rows[0].reason='daily_cap'},
  x=>{x.snapshot.history.rows[0].arena='lava'},
  x=>{x.snapshot.history.rows[0].cause='paused'},
 ];
 for(const change of mutate){
  const x=fixture();
  change(x);
  assert.throws(()=>x.project(x.input),unavailable);
 }
 const x=fixture();
 Object.assign(x.snapshot.history.rows[0],{reason:'daily_cap',coins:0});
 assert.equal(x.project(x.input).settledMatchHistory.rows[0].rewardStatus,'daily_cap');
 assert.equal(Object.hasOwn(x.project(x.input).settledMatchHistory.rows[1],'rewardStatus'),false);
});

test('errors remain generic even if the trusted reader unexpectedly throws',()=>{
 const x=fixture({read:()=>{throw new Error('credential-should-not-enter-caller-error');}});
 assert.throws(()=>x.project(x.input),unavailable);
 assert.throws(()=>x.project(null),unavailable);
 assert.throws(()=>makeAccountExportProjector(),unavailable);
 const invalidClock=makeAccountExportProjector({readGrant:()=>{assert.fail();},now:()=>NaN});
 assert.throws(()=>invalidClock(x.input),unavailable);
});

test('expires or fails closed on clock regression during the synchronous projection',()=>{
 for(const t of [now-1,now+5_000]){
  let count=0;
  const x=fixture({clock:()=>++count===1?now:t});
  assert.throws(()=>x.project(x.input),unavailable);
  assert.equal(count,2);
 }
 let count=0;
 const x=fixture({clock:()=>++count===1?now:now+4_999});
 assert.equal(x.project(x.input).version,1);
});

test('accepts only plain adapter values, not dynamic projections',()=>{
 const x=fixture();
 x.snapshot.profile=new Proxy(x.snapshot.profile,{});
 assert.throws(()=>x.project(x.input),unavailable);
 const y=fixture();
 y.snapshot.inventory=new Proxy(y.snapshot.inventory,{});
 assert.throws(()=>y.project(y.input),unavailable);
});
