// Fixed size metric transport for the capability-guarded local QA runner.
// No names, room ids, account ids, payloads, clock wall time or secrets.
const FIELDS=8;
const int=n=>Number.isSafeInteger(n)&&n>=0;
export const OWNED_TIMING_PAGE_LIMIT=256;
export function makeOwnedTimingRing(capacity=8192){
 if(!int(capacity)||capacity<1||capacity>16384)throw RangeError('owned_timing_ring_size');
 const rows=new Array(capacity);
 let start=0,used=0,dropped=0,produced=0;
 return Object.freeze({
  // [atUs, lateUs, tickUs, simulationUs, snapshotBuildUs,
  //  snapshotWriteUs, activeRooms, activeConnectedSeats].
  record(values){
   if(!Array.isArray(values)||values.length!==FIELDS||!values.every(int))throw TypeError('owned_timing_row');
   if(produced===Number.MAX_SAFE_INTEGER)throw RangeError('owned_timing_ordinal_exhausted');
   const row=[++produced,...values];
   if(used===capacity){rows[start]=row;start=(start+1)%capacity;dropped++;}
   else{rows[(start+used)%capacity]=row;used++;}
  },
  take(limit=OWNED_TIMING_PAGE_LIMIT){
   if(!int(limit)||limit<1||limit>OWNED_TIMING_PAGE_LIMIT)throw RangeError('owned_timing_page_size');
   const count=Math.min(limit,used),samples=[];
   for(let i=0;i<count;i++){
    samples.push(rows[start]);rows[start]=undefined;start=(start+1)%capacity;
   }
   used-=count;
   const page={dropped,remaining:used,lastProduced:produced,samples};
   dropped=0;
   return page;
  }
 });
}
