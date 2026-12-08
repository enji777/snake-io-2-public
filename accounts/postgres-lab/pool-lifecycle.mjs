import {setTimeout as delay} from 'node:timers/promises';

const timedOut=Symbol('postgres_pool_close_timeout');
const safeCode=value=>typeof value==='string'&&/^[A-Z0-9_]{3,30}$/.test(value)?value:'unknown';

// pg-pool can report an empty pool before its idle sockets finish closing.
// Own a fresh pool wherever possible; the observer also tracks previously
// opened clients when a caller checks them out during this adapter's life.
export function observePostgresPool(pool,{timeoutMs=2000,onError}={}){
 if(!Number.isSafeInteger(timeoutMs)||timeoutMs<25||timeoutMs>30000)
  throw RangeError('invalid_pg_pool_shutdown_timeout');
 const sockets=new Map();
 const track=client=>{
  if(sockets.has(client)||typeof client?.once!=='function')return;
  const {promise,resolve}=Promise.withResolvers();
  sockets.set(client,promise);
  client.once('end',()=>{sockets.delete(client);resolve();});
 };
 pool.on?.('connect',track);pool.on?.('acquire',track);
 // The opt-in durable wrapper already reports pool-level idle faults. Keep
 // that intact; the authority checkout owns its separate fatal-event fence.
 if(pool.on&&pool.listenerCount?.('error')===0)pool.on('error',raw=>{
  const code=safeCode(raw?.code);
  const event=Object.assign(new Error('postgres_idle_pool_error'),{code});
  if(onError)onError(event);else console.error(event.message,code);
 });
 let closing;
 const whenSocketsClose=()=>Promise.all(sockets.values());
 return {
  whenSocketsClose,
  close(){
   return closing??=(async()=>{
    const timer=new AbortController();
    const completion=(async()=>{
     await pool.end();
     // Once end() begins, the pool cannot admit any more checkouts.
     await whenSocketsClose();
     pool.off?.('connect',track);pool.off?.('acquire',track);
    })();
    try{
     if(await Promise.race([completion,delay(timeoutMs,timedOut,{signal:timer.signal})])===timedOut)
      throw Error('postgres_pool_close_timeout');
    }finally{timer.abort();}
   })();
  }
 };
}
