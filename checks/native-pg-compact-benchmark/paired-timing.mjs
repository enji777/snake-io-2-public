const maxSnapshots=4096, lateMs=120;
const finite=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
const round=n=>Math.round(n*10)/10;

// Both inputs are on the *same* monotonic clock in the owned process and
// paired only by verified frame ordinal. A write callback is downstream
// of the JS offer, not an ACK, clock synchronization, or network timestamp.
export function summarizePairedTiming(writes,receives){
 if(!Array.isArray(writes)||!Array.isArray(receives)||writes.length!==receives.length||
  writes.length>maxSnapshots)throw RangeError('owned_sse_pair_count_invalid');
 let lateReceiveCount=0,senderGapCount=0,postOfferSpreadCount=0,backpressuredWrites=0;
 let maxReceiveGapMs=null,maxOfferGapMs=null,longestLateGap=null,priorWrite=null,priorReceive=null;
 for(let i=0;i<writes.length;i++){
  const w=writes[i],at=receives[i];
  if(!w||!finite(w.offeredAt)||!finite(at)||at<w.offeredAt||
   w.callbackAt!=null&&(!finite(w.callbackAt)||w.callbackAt<w.offeredAt)||
   w.backpressured!==undefined&&typeof w.backpressured!=='boolean'||
   priorWrite&&(w.offeredAt<priorWrite.offeredAt||at<priorReceive))
   throw RangeError('owned_sse_pair_clock_invalid');
  if(w.backpressured)backpressuredWrites++;
  if(priorWrite){
   const offerGapMs=w.offeredAt-priorWrite.offeredAt,receiveGapMs=at-priorReceive;
   if(receiveGapMs>lateMs){
    lateReceiveCount++;
    if(offerGapMs>lateMs)senderGapCount++;else postOfferSpreadCount++;
    if(maxReceiveGapMs===null||receiveGapMs>maxReceiveGapMs){
     longestLateGap={receiveGapMs:round(receiveGapMs),offerGapMs:round(offerGapMs),
      receiveAfterOfferMs:round(at-w.offeredAt),previousReceiveAfterOfferMs:round(priorReceive-priorWrite.offeredAt),
      writeCallbackAfterOfferMs:w.callbackAt==null?null:round(w.callbackAt-w.offeredAt),
      backpressured:w.backpressured===true};
    }
   }
   maxOfferGapMs=Math.max(maxOfferGapMs??0,offerGapMs);
   maxReceiveGapMs=Math.max(maxReceiveGapMs??0,receiveGapMs);
  }
  priorWrite=w;priorReceive=at;
 }
 return {snapshots:writes.length,lateReceiveCount,senderGapCount,postOfferSpreadCount,backpressuredWrites,
  maxReceiveGapMs:maxReceiveGapMs===null?null:round(maxReceiveGapMs),
  maxOfferGapMs:maxOfferGapMs===null?null:round(maxOfferGapMs),longestLateGap};
}
