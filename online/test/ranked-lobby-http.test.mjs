import {createServer} from 'node:http';
import {once} from 'node:events';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRankedLobbyHttp} from '../ranked-lobby-http.mjs';

async function fixture(t){
 let now=1000;
 const signed=new Map([['s1',{id:1,name:'First'}],['s2',{id:2,name:'Next'}],['s3',{id:3,name:'Almost'}]]);
 const started=[];
 const faults={unknown:false};
 const handler=createRankedLobbyHttp({now:()=>now,
  sessionUser:req=>signed.get(req.headers.cookie?.replace(/^snake_session=/,'')),
  readProfile:({id})=>({accountId:id,rating:1000,revision:0,eligiblePriorMatches:id===3?9:10,allowed:true}),
  async start(handoff,{identities}){
   started.push({handoff,identities});
   if(faults.unknown)throw Error('fixture_unknown_start');
   return {state:'running'};
  }
 });
 const app=createServer(async(req,res)=>{
  if(await handler(req,res,new URL(req.url,'http://127.0.0.1').pathname))return;
  res.writeHead(404);res.end();
 });
 t.after(()=>new Promise((resolve,reject)=>app.close(e=>e?reject(e):resolve())));
 const ready=once(app,'listening');app.listen(0,'127.0.0.1');await ready;
 const origin='http://127.0.0.1:'+app.address().port;
 const call=async(path,{id,body,overrides={},expected=200}={})=>{
  const headers={...(id?{Cookie:'snake_session=s'+id}:{})};
  if(body!==undefined)Object.assign(headers,{Origin:origin,'Content-Type':'application/json','X-Snake-Account-Id':String(id??'')});
  const response=await fetch(origin+'/ranked/'+path,{method:body===undefined?'GET':'POST',
   body:body===undefined?undefined:JSON.stringify(body),headers:{...headers,...overrides}});
  assert.equal(response.status,expected);
  return expected===404?null:response.json();
 };
 return {call,started,signed,faults,advance:ms=>now+=ms};
}
test('ranked lobby shows real scoped eligibility and requires two current account confirmations',async t=>{
 const {call,started}=await fixture(t);
 assert.deepEqual(await call('status'),{state:'guest',accountId:null,expected:10,completed:0,rating:null,canEnroll:false});
 assert.equal((await call('status',{id:3})).state,'ineligible');
 await call('enqueue',{id:3,body:{},expected:403});
 await call('enqueue',{id:1,body:{rating:2000},expected:400});
 await call('enqueue',{id:1,body:{},overrides:{'X-Snake-Account-Id':'2'},expected:409});
 const a=await call('enqueue',{id:1,body:{}});
 assert.equal(a.state,'searching');
 const b=await call('enqueue',{id:2,body:{}});
 const first=await call('status',{id:1});
 assert.equal(b.state,'ready_check');assert.equal(b.proposalId,first.proposalId);
 assert.equal(first.remainingMs,10000);
 await call('ready',{id:3,body:{proposalId:b.proposalId},expected:409});
 assert.equal((await call('ready',{id:1,body:{proposalId:b.proposalId}})).ready,true);
 assert.equal(started.length,0);
 assert.equal((await call('ready',{id:2,body:{proposalId:b.proposalId}})).state,'running');
 assert.equal((await call('ready',{id:2,body:{proposalId:b.proposalId}})).state,'running');
 assert.deepEqual(started[0].identities,[{accountId:1,name:'First'},{accountId:2,name:'Next'}]);
 assert.equal(started.length,1);
});
test('expired offers and a signed-out peer never start; an uncertain start is not retried',async t=>{
 const {call,started,signed,advance,faults}=await fixture(t);
 await call('enqueue',{id:1,body:{}});
 const b=await call('enqueue',{id:2,body:{}});
 await call('ready',{id:1,body:{proposalId:b.proposalId}});
 advance(10000);
 await call('ready',{id:2,body:{proposalId:b.proposalId},expected:409});
 assert.equal((await call('status',{id:1})).state,'searching');
 const c=await call('enqueue',{id:2,body:{}});
 await call('ready',{id:1,body:{proposalId:c.proposalId}});
 const old=signed.get('s1');signed.delete('s1');
 assert.equal((await call('ready',{id:2,body:{proposalId:c.proposalId}})).state,'idle');
 assert.equal(started.length,0);
 signed.set('s1',old);faults.unknown=true;
 await call('enqueue',{id:1,body:{}});
 const d=await call('enqueue',{id:2,body:{}});
 await call('ready',{id:1,body:{proposalId:d.proposalId}});
 assert.equal((await call('ready',{id:2,body:{proposalId:d.proposalId}})).state,'blocked');
 assert.equal((await call('ready',{id:2,body:{proposalId:d.proposalId}})).state,'blocked');
 assert.equal(started.length,1);
});
