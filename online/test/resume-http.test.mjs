import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {request} from 'node:http';
import {makeServer} from '../server.mjs';

test('resume rotates the controller; a late input body from the previous stream cannot update sequence',async t=>{
 const app=makeServer();app.listen(0,'127.0.0.1');await once(app,'listening');t.after(()=>app.stop());
 const root='http://127.0.0.1:'+app.address().port;
 const post=(path,data,headers={})=>fetch(root+path,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(data),signal:AbortSignal.timeout(6000)});
 const first=await post('/room',{mode:'sandbox'});assert.equal(first.status,201);
 const cookie=first.headers.get('set-cookie').split(';',1)[0],p=await first.json();
 const room='/room/'+p.room;
 const watch=token=>fetch(root+room+'/stream',{headers:{authorization:'Bearer '+token},signal:AbortSignal.timeout(6000)});
 const oldStream=await watch(p.token);assert.equal(oldStream.status,200);
 const withLocator={id:p.id};
 assert.equal((await post(room+'/resume',withLocator,{origin:'https://wrong.invalid',cookie})).status,403);
 assert.equal((await post(room+'/resume',withLocator,{origin:root})).status,401);
 const guard=await post(room+'/resume',withLocator,{origin:root,cookie,'X-Snake-Resume-Mode':'automatic'});
 assert.equal(guard.status,409);
 assert.equal(guard.headers.get('set-cookie'),null);
 assert.deepEqual(await guard.json(),{error:'resume_in_use'});
 const stillLive=await watch(p.token);assert.equal(stillLive.status,409);
 assert.deepEqual(await stillLive.json(),{error:'already_streaming'});

 const body=JSON.stringify({seq:99,angle:0,boost:true}), route=room+'/input';
 let arrival;
 const waiting=new Promise(resolve=>{arrival=resolve;});
 const track=req=>{if(req.url===route){app.off('request',track);arrival();}};
 app.on('request',track);
 let result;
 const late=new Promise(resolve=>{result=resolve;});
 const pending=request(root+route,{method:'POST',headers:{authorization:'Bearer '+p.token,'content-type':'application/json','content-length':Buffer.byteLength(body)}},res=>{res.resume();result(res.statusCode);});
 pending.on('error',()=>result(0));pending.flushHeaders();pending.write(body.slice(0,4));await waiting;

 const action=await post(room+'/resume',withLocator,{origin:root,cookie});assert.equal(action.status,200);
 const next=await action.json();assert.equal(next.id,p.id);assert.equal(next.room,p.room);assert.equal(next.seq,0);assert.notEqual(next.token,p.token);
 pending.end(body.slice(4));assert.equal(await late,409);
 const rejected=await watch(p.token);assert.equal(rejected.status,401);await rejected.arrayBuffer();
 const fresh=await watch(next.token);assert.equal(fresh.status,200);
 const reader=fresh.body.getReader(),dec=new TextDecoder();let text='';
 while(!text.includes('\n\n')){const {value,done}=await reader.read();assert.equal(done,false);text+=dec.decode(value,{stream:true});}
 assert.match(text,/event: welcome/);const welcome=JSON.parse(text.split('\ndata: ')[1].split('\n\n')[0]);assert.deepEqual(welcome,{id:p.id,seq:0});
 await reader.cancel();void oldStream.body.cancel().catch(()=>{});
});
