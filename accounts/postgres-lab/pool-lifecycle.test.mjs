import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {setImmediate as flush} from 'node:timers/promises';
import {Pool} from 'pg';
import {makePostgresAccounts,openDurablePostgresAccounts} from './postgres-accounts.mjs';
import {openDurablePostgresServer} from './durable-server.mjs';

class DeferredSocketClient extends EventEmitter{
 constructor(){super();this._queryable=true;this.callbacks=[];this.socketClosed=false;}
 connect(ready){ready();}
 end(closed){this.callbacks.push(closed);}
 closeSocket(){
  this.socketClosed=true;
  this.emit('end');
  for(const done of this.callbacks.splice(0))done?.();
 }
}
const makePool=()=>new Pool({Client:DeferredSocketClient,max:1});
const idle=async pool=>{const client=await pool.connect();client.release();return client;};

test('installed pg-pool can resolve end before socket closure and throw an unhandled late 57P01',async()=>{
 const pool=makePool(),client=await idle(pool);
 await pool.end();
 assert.equal(pool.totalCount,0);assert.equal(client.socketClosed,false);
 assert.throws(()=>client.emit('error',Object.assign(Error('synthetic backend shutdown'),{code:'57P01'})),{code:'57P01'});
 client.closeSocket();
});

test('legacy account close waits for the physical socket and reports, rather than swallows, a late admin error',async()=>{
 const events=[],pool=makePool();
 const accounts=makePostgresAccounts(pool,{onError:error=>events.push(error)});
 const client=await idle(pool);
 let closed=false;
 const closing=accounts.close();
 void closing.then(()=>{closed=true;});
 assert.equal(accounts.close(),closing);
 await flush();
 assert.equal(pool.totalCount,0);assert.equal(closed,false);
 client.emit('error',Object.assign(Error('fixture raw detail'),{code:'57P01'}));
 assert.equal(events.length,1);assert.equal(events[0].code,'57P01');
 assert.equal(events[0].message,'postgres_idle_pool_error');
 assert.equal(closed,false);
 client.closeSocket();await closing;assert.equal(closed,true);
});

test('a closing socket is bounded; existing durable/supervisor pool error reporting is not duplicated',async()=>{
 const reported=[],extra=[],pool=makePool();
 pool.on('error',error=>reported.push(error.code));
 const accounts=makePostgresAccounts(pool,{poolShutdownTimeoutMs:30,onError:error=>extra.push(error)});
 const client=await idle(pool);
 await assert.rejects(accounts.close(),{message:'postgres_pool_close_timeout'});
 client.emit('error',Object.assign(Error('old idle socket'),{code:'57P01'}));
 assert.deepEqual(reported,['57P01']);assert.deepEqual(extra,[]);
 client.closeSocket();
});

test('explicit delegating pool facades without EventEmitter methods remain compatible',async()=>{
 let ends=0;
 const facade={async query(){throw Error('unused');},async end(){ends++;}};
 const accounts=makePostgresAccounts(facade,{});
 await accounts.close();await accounts.close();assert.equal(ends,1);
});


const holderPool=queryClaim=>{
 class AuthorityClient extends DeferredSocketClient{
  query(text){
   if(text.includes('claim_match_authority_v1'))return queryClaim();
   throw Error('unexpected fixture DB operation');
  }
 }
 const pool=new Pool({Client:AuthorityClient,max:2});
 let holder;
 pool.on('connect',client=>{holder=client;});
 return {pool,holder:()=>holder};
};
const validClaim=()=>Promise.resolve({rows:[{result:0,pid:51}]});

for(const opener of ['direct accounts','server wrapper'])test('durable '+opener+' waits for its reserved authority socket to actually end',async()=>{
 const {pool,holder}=holderPool(validClaim);
 const notices=[],losses=[];
 const option={onError:error=>notices.push(error.code)};
 const app=opener==='direct accounts'?
  await openDurablePostgresAccounts(pool,{...option,onAuthorityLost:error=>losses.push(error)}):
  await openDurablePostgresServer(pool,{accountsOptions:option,onAuthorityLost:error=>losses.push(error)});
 const client=holder();
 assert.equal(pool.listenerCount('connect'),2,'fixture plus one observer');
 assert.equal(pool.listenerCount('error'),1,'one pool reporter');
 let stopped=false;
 const closing=(opener==='direct accounts'?app.close():app.stop()).then(()=>{stopped=true;});
 await flush();
 assert.equal(pool.totalCount,0);assert.equal(client.socketClosed,false);assert.equal(stopped,false);
 client.emit('error',Object.assign(Error('synthetic closing holder'),{code:'57P01'}));
 assert.deepEqual(notices,['57P01']);assert.deepEqual(losses,[]);
 await flush();assert.equal(stopped,false);
 client.closeSocket();await closing;assert.equal(stopped,true);
});

test('failed claim rejects immediately but its idle reporter remains through delayed disposal',async()=>{
 const {pool,holder}=holderPool(async()=>{throw Error('match_authority_in_use');});
 const errors=[];
 await assert.rejects(openDurablePostgresServer(pool,{
  accountsOptions:{onError:error=>errors.push(error.code)},onAuthorityLost:()=>assert.fail('never served')
 }),{message:'match_authority_in_use'});
 assert.equal(holder().socketClosed,false);assert.equal(pool.listenerCount('error'),1);
 holder().emit('error',Object.assign(Error('synthetic late rejected holder'),{code:'57P01'}));
 assert.deepEqual(errors,['57P01']);
 holder().closeSocket();await flush();
 assert.equal(pool.listenerCount('error'),0);
 await pool.end();
});

test('startup claim deadline is still bounded without drain and keeps reporter for caller disposal',async()=>{
 const claim=Promise.withResolvers(),{pool,holder}=holderPool(()=>claim.promise);
 const notices=[],losses=[];
 await assert.rejects(openDurablePostgresServer(pool,{
  accountsOptions:{onError:error=>notices.push(error.code),authorityStartupTimeoutMs:35},
  onAuthorityLost:error=>losses.push(error)
 }),{message:'authority_startup_timeout',phase:'claim'});
 const client=holder();
 assert.equal(client.socketClosed,false);
 assert.equal(pool.listenerCount('error'),1);
 claim.resolve(await validClaim());
 client.emit('error',Object.assign(Error('synthetic late timed out holder'),{code:'57P01'}));
 assert.deepEqual(notices,['57P01']);assert.deepEqual(losses,[]);
 await pool.end();client.closeSocket();
});

test('durable setup rejects unsupported preexisting idle clients rather than certify unobserved close',async()=>{
 const {pool}=holderPool(validClaim),client=await idle(pool);
 await assert.rejects(openDurablePostgresAccounts(pool,{onAuthorityLost:()=>{}}),
  {message:'durable_pg_pool_must_be_fresh'});
 await assert.rejects(openDurablePostgresServer(pool,{onAuthorityLost:()=>{}}),
  {message:'durable_pg_pool_must_be_fresh'});
 assert.equal(pool.listenerCount('error'),0,'unsupported input is rejected before observer setup');
 await pool.end();client.closeSocket();
});


test('explicit durable stop returns an honest deadline for a holder whose local socket never ends',async()=>{
 const {pool,holder}=holderPool(validClaim);
 const errors=[];
 const app=await openDurablePostgresServer(pool,{
  accountsOptions:{poolShutdownTimeoutMs:30,onError:error=>errors.push(error.code)},
  onAuthorityLost:()=>assert.fail('explicit stop is not loss of authority')
 });
 await assert.rejects(app.stop(),{message:'postgres_pool_close_timeout'});
 const client=holder();
 assert.equal(client.socketClosed,false);
 client.emit('error',Object.assign(Error('late socket after deadline'),{code:'57P01'}));
 assert.deepEqual(errors,['57P01']);
 client.closeSocket();
});

test('a live reserved holder fatal still fences the durable runtime and notifies the old supervisor',async()=>{
 const {pool,holder}=holderPool(validClaim);
 const notified=Promise.withResolvers();
 const app=await openDurablePostgresServer(pool,{
  accountsOptions:{poolShutdownTimeoutMs:100},authorityShutdownGraceMs:30,
  onAuthorityLost:error=>notified.resolve(error)
 });
 const client=holder();
 client.emit('error',Object.assign(Error('synthetic live holder fatal'),{code:'57P01'}));
 await flush();
 assert.throws(()=>app.listen(0,'127.0.0.1'),{message:'authority_lost'});
 const result=await notified.promise;
 assert.equal(result.message,'authority_lost');assert.equal(result.reason,'connection_lost');
 assert.equal(client.socketClosed,false,'host receives bounded notification while the socket has not yet ended');
 client.closeSocket();
});
