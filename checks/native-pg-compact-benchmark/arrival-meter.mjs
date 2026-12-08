const maxEventChars=256*1024,maxChunkBytes=1024*1024,maxSnapshots=4096;
const allow=(value,choices,fallback)=>typeof value==='string'&&choices.includes(value.toLowerCase())?value.toLowerCase():fallback;
const round=n=>Math.round(n*10)/10;

// Passive receipt-side meter for the game's bounded LF-framed SSE sample.
// Feed entity bytes *after* content decoding but before line parsing and
// stamp each read at receipt. Never attach credentials, raw headers or events.
export function makeSnapshotArrivalMeter({httpVersion,contentEncoding}={}){
 const http=allow(httpVersion,['1.0','1.1','2','2.0','3','3.0'],'unknown');
 const coding=contentEncoding==null? 'identity':allow(contentEncoding,['identity','br','gzip','deflate','zstd'],'other');
 const decoder=new TextDecoder('utf-8',{fatal:true});
 const gaps=[];
 let pending='',lastChunk=null,lastSnapshot=null,snapshots=0,sseBytes=0,longGaps=0,bursts=0,maxGap=null,ended=false,incompleteUtf8=false;
 return Object.freeze({
  observe(bytes,at){
   if(ended||!(bytes instanceof Uint8Array)||bytes.length>maxChunkBytes||!Number.isFinite(at)||at<0||
    lastChunk!==null&&at<lastChunk)throw RangeError('owned_sse_arrival_sample_invalid');
   lastChunk=at;
   pending+=decoder.decode(bytes,{stream:true});
   let next=0,end;
   while((end=pending.indexOf('\n\n',next))!==-1){
    if(end-next>maxEventChars)throw RangeError('owned_sse_arrival_event_cap');
    const event=pending.slice(next,end);next=end+2;
    if(!event.startsWith('event: snapshot\ndata: '))continue;
    if(++snapshots>maxSnapshots)throw RangeError('owned_sse_arrival_snapshot_cap');
    sseBytes+=Buffer.byteLength(event)+2;
    if(lastSnapshot!==null){
     const ms=at-lastSnapshot;
     gaps.push(ms);
     if(ms>120)longGaps++;
     if(ms<=5)bursts++;
     maxGap=Math.max(maxGap??0,ms);
    }
    lastSnapshot=at;
   }
   pending=pending.slice(next);
   if(pending.length>maxEventChars)throw RangeError('owned_sse_arrival_event_cap');
  },
  finish(){
   if(ended)return;
   ended=true;
   try{pending+=decoder.decode();}catch{incompleteUtf8=true;}
  },
  summary(){
   const sorted=gaps.toSorted((a,b)=>a-b);
   return {httpVersion:http,contentEncoding:coding,snapshots,sseBytes,
    receiveGapP95Ms:sorted.length?round(sorted[Math.ceil(.95*sorted.length)-1]):null,
    receiveGapMaxMs:maxGap===null?null:round(maxGap),gapsOver120Ms:longGaps,
    burstsWithin5Ms:bursts,unfinishedEvent:pending.length>0||incompleteUtf8};
  }
 });
}
