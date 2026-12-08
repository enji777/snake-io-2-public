import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {makeUnifiedServer} from '../server.mjs';
import {makeAccountMutationFence} from './account-mutation-fence.mjs';

test('seal is irreversible; releases are idempotent and all waiters wait for the last permit',async()=>{
 const fence=makeAccountMutationFence();
 await assert.rejects(fence.waitForIdle(0),/not_sealed/);
 const first=fence.enter(),last=fence.enter();
 fence.seal();fence.seal();
 assert.equal(fence.enter(),null);
 const drain1=fence.waitForIdle(1000),drain2=fence.waitForIdle(1000);
 first();first();
 assert.equal(await fence.waitForIdle(0),false);
 assert.equal(await fence.waitForIdle(10),false);
 last();last();
 assert.deepEqual(await Promise.all([drain1,drain2]),[true,true]);
 assert.equal(await fence.waitForIdle(0),true);
 assert.equal(fence.enter(),null);
});

test('invalid timeout does not reopen a sealed empty fence',async()=>{
 const fence=makeAccountMutationFence();
 fence.seal();
 for(const wrong of [-1,0.5,NaN,Infinity,'10',undefined,0x80000000]){
  await assert.rejects(fence.waitForIdle(wrong),/timeout_invalid/);
 }
 assert.equal(await fence.waitForIdle(0),true);
 assert.equal(fence.enter(),null);
});

async function boot(t,config){
 const accounts={
  drainMatchOutbox(){},close(){},roomIdentity(){},
  ...config.accounts
 };
 const server=makeUnifiedServer({...config,accounts});
 const listening=once(server,'listening');
 server.listen(0,'127.0.0.1');
 await listening;
 const root='http://127.0.0.1:'+server.address().port;
 const controller=new AbortController();
 t.after(async()=>{
  config.finishPending?.();controller.abort();await server.stop();
 });
 const req=(path,options={})=>fetch(root+path,{...options,
  signal:AbortSignal.any([controller.signal,AbortSignal.timeout(6000),...(options.signal?[options.signal]:[])])
 });
 return {req};
}

test('loopback admission is after the gate; unfinished HTTP mutations survive finish and disconnect',{timeout:8000},async t=>{
 const fence=makeAccountMutationFence();
 const login=Promise.withResolvers(),purchase=Promise.withResolvers(),closed=Promise.withResolvers();
 const gateEntered=Promise.withResolvers(),openGate=Promise.withResolvers();
 const holdLogin=Promise.withResolvers(),holdPurchase=Promise.withResolvers();
 const accounted=[];
 const {req}=await boot(t,{
  accountMutationFence:fence,
  finishPending(){openGate.resolve();holdLogin.resolve();holdPurchase.resolve();},
  async requestGate(req,res,url){
   if(req.headers['x-fixture-admitted']!=='1'){
    res.writeHead(401);res.end('gate');return true;
   }
   if(url.searchParams.has('hold')){
    gateEntered.resolve();
    await openGate.promise;
   }
   return false;
  },
  accounts:{async handle(req,res){
   const path=req.url.split('?',1)[0];
   if(!path.startsWith('/api/account/'))return false;
   accounted.push([req.method,path]);
   if(path==='/api/account/login'){
    req.socket.once('close',closed.resolve);
    login.resolve();
    await holdLogin.promise;
   }else if(path==='/api/account/buy'){
    res.writeHead(200);res.end('ack');
    purchase.resolve();
    await holdPurchase.promise;
    return true;
   }
   if(!res.destroyed){res.writeHead(200);res.end('handled');}
   return true;
  }}
 });
 const admitted={'X-Fixture-Admitted':'1'};
 const disconnect=new AbortController();
 const pendingLogin=req('/api/account/login',{method:'POST',headers:admitted,signal:disconnect.signal})
  .then(()=>'response',error=>error.name);
 await login.promise;
 const alreadyReplied=req('/api/account/buy',{method:'POST',headers:admitted});
 await purchase.promise;
 assert.equal(await (await alreadyReplied).text(),'ack');

 const waitingGate=req('/api/account/equip?hold',{method:'POST',headers:admitted});
 await gateEntered.promise;
 fence.seal();

 disconnect.abort();
 assert.equal(await pendingLogin,'AbortError');
 await closed.promise;
 assert.equal(await fence.waitForIdle(0),false);
 holdLogin.resolve();
 assert.equal(await fence.waitForIdle(15),false,'buy still holds after response finished');
 holdPurchase.resolve();
 assert.equal(await fence.waitForIdle(1000),true,'pending requestGate is not an admitted mutation');

 openGate.resolve();
 const blocked=await waitingGate;
 assert.equal(blocked.status,503);
 assert.equal(blocked.headers.get('cache-control'),'no-store');
 assert.equal(blocked.headers.get('set-cookie'),null);
 assert.deepEqual(await blocked.json(),{error:'account_maintenance'});
 const recovery=await req('/api/account/recovery/reset',{method:'POST',headers:admitted});
 assert.equal(recovery.status,503);
 assert.deepEqual(await recovery.json(),{error:'account_maintenance'});
 const denied=await req('/api/account/register',{method:'POST'});
 assert.equal(denied.status,401);
 assert.equal(await denied.text(),'gate');

 const profile=await req('/api/account/me',{headers:admitted});
 assert.equal(await profile.text(),'handled');
 assert.equal((await req('/api/account/me',{method:'HEAD',headers:admitted})).status,200);
 const room=await req('/room',{method:'POST',
  headers:{...admitted,'Content-Type':'application/json'},body:JSON.stringify({mode:'timed'})});
 assert.equal(room.status,201);
 assert.equal((await room.json()).mode,'timed');
 assert.deepEqual(accounted,[
  ['POST','/api/account/login'],['POST','/api/account/buy'],['GET','/api/account/me'],['HEAD','/api/account/me']
 ]);
});

test('an injected handler rejection releases its permit; without opt-in account POST is unchanged',async t=>{
 const fence=makeAccountMutationFence();
 const failed=await boot(t,{accountMutationFence:fence,accounts:{async handle(){throw 400;}}});
 const reply=await failed.req('/api/account/buy',{method:'POST'});
 assert.equal(reply.status,400);
 fence.seal();
 assert.equal(await fence.waitForIdle(0),true);

 const legacy=await boot(t,{accounts:{async handle(req,res){
  assert.equal(req.method,'POST');
  res.writeHead(201);res.end('created');return true;
 }}});
 const registration=await legacy.req('/api/account/register',{method:'POST'});
 assert.equal(registration.status,201);
 assert.equal(await registration.text(),'created');
});
