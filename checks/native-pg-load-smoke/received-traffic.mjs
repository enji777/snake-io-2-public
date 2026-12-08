const numeric=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
const maxWindows=7200, maxFrames=200000, maxWaves=128;
export const ssePacketBodyBytes=packet=>Buffer.byteLength(packet,'utf8')+2; // The consumed LF LF delimiter.

export function percentile(rows,q){
 if(!rows.length)return null;
 const ascending=rows.slice().sort((a,b)=>a-b);
 return ascending[Math.max(0,Math.ceil(q*ascending.length)-1)];
}

// Measures complete SSE snapshot bodies at the recipient after accepted
// HTTP transfer, not IP/TLS overhead or the sender's attempted bytes.
export function makeReceivedSnapshotMeter(){
 let open=null,lastAt=-1,reports=0;
 const completed=[];
 function finish(at){
  if(!open)return;
  // Only fully contained receive-time windows. Keep real zero-byte bins.
  const count=Math.floor((at-open.start)/1000);
  if(count>maxWindows)throw RangeError('owned_traffic_window_cap');
  const bytesPerSecond=Array.from({length:count},(_,i)=>open.bins[i]??0);
  if(++reports>maxWaves)throw RangeError('owned_traffic_wave_cap');
  completed.push({wave:open.wave,bytesPerSecond,activeSnapshotCount:open.frames,
   frameP50:percentile(open.frameSizes,.5),frameP95:percentile(open.frameSizes,.95)});
  open=null;
 }
 return Object.freeze({
  record({wave,phase,at,bytes}){
   if(!Number.isSafeInteger(wave)||wave<0||!numeric(at)||at<lastAt||
    !Number.isSafeInteger(bytes)||bytes<2||bytes>2*1024*1024||typeof phase!=='string')throw TypeError('owned_traffic_invalid_sample');
   lastAt=at;
   if(open&&(phase!=='active'||open.wave!==wave))finish(at);
   if(phase!=='active')return;
   if(!open)open={wave,start:at,frames:0,frameSizes:[],bins:[]};
   const bucket=Math.floor((at-open.start)/1000);
   if(++open.frames>maxFrames||bucket>=maxWindows)throw RangeError('owned_traffic_sample_cap');
   open.frameSizes.push(bytes);open.bins[bucket]=(open.bins[bucket]??0)+bytes;
  },
  report(){
   if(open)throw Error('owned_traffic_incomplete_wave');
   return completed.map(w=>({...w,bytesPerSecond:[...w.bytesPerSecond]}));
  }
 });
}
