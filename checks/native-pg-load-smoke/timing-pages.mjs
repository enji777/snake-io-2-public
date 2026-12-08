import {OWNED_TIMING_PAGE_LIMIT} from '../../online/owned-timing.mjs';

export const traceFields=Object.freeze(['ordinal','atUs','lateUs','tickUs','simulationUs','snapshotBuildUs','snapshotWriteUs','activeRooms','activeConnectedSeats']);
const numeric=n=>Number.isSafeInteger(n)&&n>=0;
const stableShape=(o,fields)=>o&&Object.keys(o).length===fields.length&&fields.every(k=>Object.hasOwn(o,k));

export function makeTimingPageCollector({maxRows=200_000,onRows}={}){
 if(onRows!==undefined&&typeof onRows!=='function')throw TypeError('owned_timing_trace_sink');
 if(!numeric(maxRows)||maxRows<1||maxRows>300_000)throw RangeError('owned_timing_trace_cap');
 let next=1,lastAt=-1,producer=0,done=false,pages=0,invalid=false;
 const samples=[];
 function reject(code){invalid=true;throw Error(code);}
 return Object.freeze({
  append(page){
   if(done||invalid)reject('owned_timing_already_closed');
   if(!stableShape(page,['dropped','remaining','lastProduced','samples'])||
     !numeric(page.dropped)||!numeric(page.remaining)||!numeric(page.lastProduced)||
     !Array.isArray(page.samples)||page.samples.length>OWNED_TIMING_PAGE_LIMIT||
     page.remaining>16384||page.lastProduced<producer)reject('owned_timing_malformed_page');
   if(page.dropped!==0)reject('owned_timing_dropped_samples');
   const last=next-1+page.samples.length;
   if(last+page.remaining!==page.lastProduced)reject('owned_timing_missed_batch');
   if(last>maxRows)reject('owned_timing_trace_cap');
   for(const row of page.samples){
    if(!Array.isArray(row)||row.length!==traceFields.length||!row.every(numeric)||
       row[0]!==next||row[1]<=lastAt||row[3]+2<row[4]+row[5]+row[6])reject('owned_timing_bad_ordinal_or_sample');
    if(!onRows)samples.push(row.slice());next++;lastAt=row[1];
   }
   producer=page.lastProduced;
   if(page.samples.length){
    pages++;
    if(onRows){
     try{onRows(page.samples);}catch{reject('owned_timing_trace_sink_failed');}
    }
   }
  },
  finish(lastProduced){
   if(done||invalid||!numeric(lastProduced)||lastProduced!==producer||lastProduced!==next-1)
    reject('owned_timing_unflushed_final');
   done=true;
   return {dropped:0,pages,lastProduced,...(!onRows?{samples}:{})};
  }
 });
}
