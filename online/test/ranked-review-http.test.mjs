import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createRankedReviewHttp} from '../ranked-review-http.mjs';

test('disputed ranked outcome routes are private and only write one explicit participant request',async()=>{
 const matchId='rank_'+'c'.repeat(64),saved=new Map(),calls=[];
 const review={
  mine(id,key){
   const ticket=saved.get(id)??null;
   return {canSubmit:key===matchId&&id<3&&!ticket,ticket:key===matchId&&id<3?ticket:null};
  },
  submit(id,key,reason){
   calls.push([id,key,reason]);
   if(key!==matchId||id>=3)throw Error('ranked_review_unavailable');
   const prior=saved.get(id);
   if(prior&&prior.reason!==reason)throw Error('ranked_review_conflict');
   const ticket=prior??{reason,status:'open',createdAt:1000,accountId:id};
   saved.set(id,ticket);return {canSubmit:false,ticket};
  }
 };
 const handler=createRankedReviewHttp({review,sessionUser:req=>{
  const id=Number(req.headers.cookie?.replace(/^snake_session=/,''));
  return id>0?{id}:null;
 }});
 const app=createServer(async(req,res)=>{
  if(await handler(req,res,new URL(req.url,'http://127.0.0.1')))return;
  res.writeHead(404);res.end();
 });
 const listen=once(app,'listening');app.listen(0,'127.0.0.1');await listen;
 const origin='http://127.0.0.1:'+app.address().port;
 const call=async({id,body,expected=200,headers={}}={})=>{
  const r=await fetch(origin+'/ranked/review'+(body===undefined?'?matchId='+matchId:''),{
   method:body===undefined?'GET':'POST',
   headers:{...(id?{Cookie:'snake_session='+id}:{}),...(body===undefined?{}:{Origin:origin,
    'Content-Type':'application/json','X-Snake-Account-Id':String(id??'')}),...headers},
   body:body===undefined?undefined:JSON.stringify(body)
  });
  assert.equal(r.status,expected);
  return expected===404?null:r.json();
 };
 try{
  await call({expected:401});
  await call({id:1,headers:{Forwarded:'proto=http'},expected:404});
  assert.deepEqual(await call({id:1}),{accountId:1,canSubmit:true,ticket:null});
  assert.deepEqual(await call({id:3}),{accountId:3,canSubmit:false,ticket:null});
  await call({id:1,body:{matchId,reason:'spoof'},expected:400});
  await call({id:1,body:{matchId,reason:'result'},headers:{'X-Snake-Account-Id':'2'},expected:409});
  assert.deepEqual(calls,[]);
  const report=await call({id:1,body:{matchId,reason:'result'}});
  assert.deepEqual(report,{accountId:1,canSubmit:false,ticket:{status:'open',reason:'result',createdAt:1000}});
  assert.deepEqual(await call({id:2}),{accountId:2,canSubmit:true,ticket:null});
  assert.deepEqual(await call({id:1}),report);
  assert.deepEqual(await call({id:1,body:{matchId,reason:'result'}}),report);
  assert.equal((await call({id:1,body:{matchId,reason:'conduct'},expected:409})).error,'ranked_review_conflict');
  assert.equal(saved.size,1);
 }finally{await new Promise((ok,no)=>app.close(error=>error?no(error):ok()));}
});
