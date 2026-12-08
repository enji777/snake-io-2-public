export const PEER_BASE_DELAY=66;
export const PEER_MAX_DELAY=138;

// This clock is only for rendering other snakes. It never schedules input,
// prediction, the local camera, or the simulation.
export function makePeerTimeline(){
 let received=null,tick=null,guard=0,lastPaint=null,playhead=null;
 function reset(){
  received=null;tick=null;guard=0;lastPaint=null;playhead=null;
 }
 function observe(at,seq){
  if(!Number.isFinite(at)||!Number.isSafeInteger(seq))return;
  if(tick!==null&&seq<=tick)return;
  if(received!==null){
   const elapsed=Math.max(0,at-received),expected=(seq-tick)*40;
   const deviation=Math.max(0,elapsed-expected);
   // Increase on late packets, decay slowly after bursts.
   guard=Math.min(PEER_MAX_DELAY-PEER_BASE_DELAY,Math.max(guard*Math.exp(-elapsed/1500),deviation*.9));
  }
  received=at;tick=seq;
 }
 function target(){return PEER_BASE_DELAY+guard;}
 function sample(now){
  const wanted=now-target();
  if(lastPaint===null||now-lastPaint>250){
   lastPaint=now;
   playhead=playhead===null?wanted:Math.max(playhead,wanted);
   return playhead;
  }
  const elapsed=Math.max(0,now-lastPaint);
  lastPaint=Math.max(lastPaint,now);
  // Never run backward. Slow temporarily while building a larger buffer.
  playhead=Math.max(playhead+elapsed*.45,Math.min(wanted,playhead+elapsed*1.12));
  return playhead;
 }
 return {observe,sample,reset,target};
}
