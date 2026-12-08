const MAX_QUEUED_BYTES=64*1024;

// Stable for both JSON and opt-in compact streams. A write that returned
// false was accepted by Node, but no newer snapshots should be queued on
// top of it. Once Node drains, the next simulation tick offers its current
// full state; there is deliberately no per-client snapshot queue.
export function streamCanAccept(response){
 if(response.destroyed||response.writableEnded)return false;
 if(response.writableLength>MAX_QUEUED_BYTES){
  response.destroy();
  return false;
 }
 return !response.writableNeedDrain;
}
