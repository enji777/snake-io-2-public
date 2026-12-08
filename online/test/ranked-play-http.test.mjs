import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createRankedPlayHttp} from '../ranked-play-http.mjs';

test('ranked play transport reports own state, fences writes, and closes SSE subscriptions',async()=>{
 const active=new Set(), calls=[],id='rank_'+'9'.repeat(64),controller=new AbortController();
 const runtime={
  view:()=>({state:'idle'}),
  subscribe(accountId,listener){
   const ref={accountId,listener};active.add(ref);
   listener({state:'running',matchId:id,seatId:'seat-own'});
   return ()=>active.delete(ref);
  },
  input(accountId,matchId,cmd){calls.push([accountId,matchId,cmd]);return 'ok';},
  leave(accountId,matchId){calls.push([accountId,matchId]);return 'ok';}
 };
 const handler=createRankedPlayHttp({
  sessionUser:req=>req.headers.cookie==='snake_session=local'?{id:17}:null,runtime
 });
 const server=createServer(async(req,res)=>{
  const path=new URL(req.url,'http://127.0.0.1').pathname;
  if(await handler(req,res,path))return;
  res.writeHead(404);res.end();
 });
 const listen=once(server,'listening');server.listen(0,'127.0.0.1');await listen;
 const origin='http://127.0.0.1:'+server.address().port,cookie={Cookie:'snake_session=local'};
 try{
  assert.equal((await fetch(origin+'/ranked/live')).status,401);
  assert.equal((await fetch(origin+'/ranked/live',{headers:{...cookie,Forwarded:'proto=http'}})).status,404);
  const response=await fetch(origin+'/ranked/live',{headers:cookie,signal:controller.signal});
  assert.equal(response.status,200);assert.equal(active.size,1);
  const reader=response.body.getReader(),dec=new TextDecoder();
  let first='';
  while(!first.includes('\n\n')){
   const chunk=await reader.read();assert.equal(chunk.done,false);first+=dec.decode(chunk.value,{stream:true});
  }
  assert.deepEqual(JSON.parse(first.split('\ndata: ')[1].trim()),{
   state:'running',matchId:id,seatId:'seat-own',accountId:17
  });
  const post=async(path,body,extra={})=>fetch(origin+'/ranked/'+path,{
   method:'POST',headers:{...cookie,Origin:origin,'Content-Type':'application/json','X-Snake-Account-Id':'17',...extra},body:JSON.stringify(body)
  });
  assert.equal((await post('input',{matchId:id,seq:1,angle:0},{'X-Snake-Account-Id':'18'})).status,409);
  assert.equal((await post('input',{matchId:id,seq:1,angle:20})).status,400);
  assert.equal((await post('leave',{matchId:id,extra:'unrequested'})).status,400);
  assert.deepEqual(calls,[]);
  assert.equal((await post('input',{matchId:id,seq:1,angle:0})).status,200);
  assert.equal((await post('leave',{matchId:id})).status,200);
  assert.deepEqual(calls,[[17,id,{seq:1,angle:0}],[17,id]]);
  handler.close();assert.equal(active.size,0);
  assert.equal((await reader.read()).done,true);
 }finally{
  controller.abort();handler.close();
  await new Promise((ok,no)=>server.close(error=>error?no(error):ok()));
 }
});
