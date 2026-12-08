import {setTimeout as delay} from 'node:timers/promises';
import {assembleOwnedPostgresStage} from '../../staging/persistent-lab.mjs';
import {openDurablePostgresAccounts} from './postgres-accounts.mjs';
import {observePostgresPool} from './pool-lifecycle.mjs';

// The host supervisor must restart a fresh process, not acquire a new lock
// for the old simulation. Close all old sockets and stop its tick/outbox first.
export async function openDurablePostgresServer(pool,{
 accountsOptions={},serverOptions={},onAuthorityLost,authorityShutdownGraceMs=1500
}={}){
 if(typeof onAuthorityLost!=='function')throw TypeError('authority_loss_supervisor_required');
 if(Number.isInteger(pool.totalCount)&&pool.totalCount!==0)throw RangeError('durable_pg_pool_must_be_fresh');
 if(!Number.isSafeInteger(authorityShutdownGraceMs)||authorityShutdownGraceMs<25||authorityShutdownGraceMs>30000)
  throw RangeError('invalid_authority_shutdown_grace');
 // pg-pool emits asynchronous errors for idle sockets separately from
 // holder errors. These do not imply loss of simulation authority.
 const reportPoolError=accountsOptions.onError??(error=>console.error('PostgreSQL pool:',error.code??error.name));
 pool.on('error',reportPoolError);
 let server,accounts,lifetime,lost=false,closing;
 const stopFencedServer=error=>{
  lost=true;
  return closing??=(async()=>{
   const timer=new AbortController();
   try{
    if(server){
     // stop() starts by stopping the tick, closing HTTP, and destroying SSE.
     // pool.end() can wait forever on a different checked-out silent client.
     await Promise.race([
      server.stop(),
      delay(authorityShutdownGraceMs,undefined,{signal:timer.signal})
     ]);
    }
   }finally{
    timer.abort();
    await onAuthorityLost(error);
   }
  })();
 };
 try{
  // A single observer sees the reserved owner checkout as well as future
  // account/settlement clients. The wrapper's idle reporter already owns
  // these pool events; the holder retains its independent fatal listener.
  lifetime=observePostgresPool(pool,{timeoutMs:accountsOptions.poolShutdownTimeoutMs});
  accounts=await openDurablePostgresAccounts(pool,{...accountsOptions,onAuthorityLost:stopFencedServer},lifetime);
  server=assembleOwnedPostgresStage(serverOptions,{...serverOptions,accounts});
  if(lost)throw Error('authority_lost');
  const listen=server.listen;
  server.listen=function(...args){
   if(lost)throw Error('authority_lost');
   return listen.apply(this,args);
  };
  return server;
 }catch(error){
  try{
   if(server)await server.stop();else if(accounts)await accounts.close();
  }finally{
   // No blocking here: startup failure must reject even if the socket
   // which failed its claim cannot close. Keep the error reporter through
   // actual closure, or through caller-owned disposal after startup timeout
   // (a pending pg checkout can arrive after the local timeout).
   if(error.message!=='authority_startup_timeout'){
    if(lifetime)void lifetime.whenSocketsClose().then(()=>pool.off('error',reportPoolError));
    else pool.off('error',reportPoolError);
   }
  }
  throw error;
 }
}
