// In-process maintenance coordination, not distributed locking. A permit
// protects the handler's promise rather than the HTTP response/socket.
export function makeAccountMutationFence(){
 let sealed=false,active=0;
 const waiters=new Set();
 return Object.freeze({
  enter(){
   if(sealed)return null;
   active++;
   let released=false;
   return ()=>{
    if(released)return;
    released=true;
    if(--active===0)for(const finish of waiters)finish(true);
   };
  },
  seal(){sealed=true;},
  async waitForIdle(timeoutMs){
   if(!sealed)throw Error('account_mutation_fence_not_sealed');
   if(!Number.isInteger(timeoutMs)||timeoutMs<0||timeoutMs>0x7fffffff)
    throw new RangeError('account_mutation_fence_timeout_invalid');
   if(active===0)return true;
   if(timeoutMs===0)return false;
   return new Promise(resolve=>{
    const finish=drained=>{
     waiters.delete(finish);
     clearTimeout(timer);
     resolve(drained);
    };
    const timer=setTimeout(()=>finish(false),timeoutMs);
    waiters.add(finish);
   });
  }
 });
}
