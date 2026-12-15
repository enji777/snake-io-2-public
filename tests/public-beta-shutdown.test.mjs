import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {makePublicBeta,beginPublicBetaShutdown} from '../deploy/public-beta.mjs';

async function boot(t,seconds){
  const app=makePublicBeta({secure:false,roundOptions:{seconds,countdown:.16}});
  app.listen(0,'127.0.0.1');await once(app,'listening');
  t.after(()=>app.stop());
  const base='http://127.0.0.1:'+app.address().port;
  const call=(path,data,token,extra)=>fetch(base+path,{
    signal:AbortSignal.timeout(6000),
    ...(data===undefined?{}:{method:'POST',body:JSON.stringify(data)}),
    headers:{...(data===undefined?{}:{'content-type':'application/json'}),...(token?{authorization:'Bearer '+token}:{}),...extra}
  });
  const join=async data=>{
    const response=await call('/room',data);
    assert.equal(response.status,201);
    return response.json();
  };
  const path=(p,name)=>'/room/'+p.room+'/'+name;
  async function watch(p){
    const stream=await call(path(p,'stream'),undefined,p.token);
    assert.equal(stream.status,200);
    const read=stream.body.getReader(),decoder=new TextDecoder();
    let buffer='';
    return async function waitFor(phase){
      for(;;){
        const index=buffer.indexOf('\n\n');
        if(index<0){
          const {value,done}=await read.read();
          assert.equal(done,false);buffer+=decoder.decode(value,{stream:true});
          continue;
        }
        const item=buffer.slice(0,index);buffer=buffer.slice(index+2);
        if(!item.startsWith('event: snapshot\ndata: '))continue;
        const frame=JSON.parse(item.split('\ndata: ')[1]);
        if(frame.round?.phase===phase)return frame.round;
      }
    };
  }
  async function start(){
    const a=await join({mode:'timed',nick:'Captain'});
    const b=await join({code:a.room,nick:'Peer'});
    const [watchA,watchB]=await Promise.all([watch(a),watch(b)]);
    await Promise.all([watchA('waiting'),watchB('waiting')]);
    assert.equal((await call(path(a,'start-round'),{},a.token,{'x-snake-protocol':'1'})).status,200);
    await Promise.all([watchA('countdown'),watchB('countdown')]);
    return [watchA,watchB];
  }
  return {app,call,start};
}

test('public beta closes admission and delivers the same finished round on both existing streams',async t=>{
  const {app,call,start}=await boot(t,1.3);
  const [a,b]=await start();
  const result=beginPublicBetaShutdown(app,{timeoutMs:4000});
  assert.equal(beginPublicBetaShutdown(app),result);
  const fresh=await call('/rooms');
  assert.equal(fresh.status,503);
  assert.deepEqual(await fresh.json(),{error:'server_draining'});
  const [first,second,shutdown]=await Promise.all([a('finished'),b('finished'),result]);
  assert.deepEqual(first.ranking,second.ranking);
  assert.equal(first.ranking.length,2);
  assert.equal(shutdown.status,'drained');
  assert.equal(app.listening,false);
});

test('public beta stops after the bound without inventing a final for an unfinished round',async t=>{
  const {app,start}=await boot(t,20);
  await start();
  const shutdown=await beginPublicBetaShutdown(app,{timeoutMs:60});
  assert.equal(shutdown.status,'deadline');
  assert.equal(shutdown.active,1);
  assert.equal(app.listening,false);
});
