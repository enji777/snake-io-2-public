// Passive same-tab timing: no client inputs, callbacks or clocks are replaced.
(() => {
 if(window!==window.top)return;
 const q=window.BuildCompare={trace:null,errors:0,run:null};
 let origFetch=fetch,active=null;
 window.fetch=async(...args)=>{
  const raw=typeof args[0]==='string'?args[0]:args[0]?.url;
  const url=new URL(raw,location.origin);
  const own=url.origin===location.origin&&/^\/room\/[A-HJ-NP-Z2-9]{6}\/(input|stream)$/.test(url.pathname);
  if(own&&url.pathname.endsWith('/input')&&q.run){
   const {seq,boost}=JSON.parse(args[1]?.body??'{}');
   if(Number.isInteger(seq)&&!q.run.pending.has(seq)&&q.run.pending.size<1024)
    q.run.pending.set(seq,{at:performance.now(),boost});
  }
  const response=await origFetch(...args);
  if(!own||!url.pathname.endsWith('/stream')||!response.ok||!response.body)return response;
  const reader=response.clone().body.getReader(),decoder=new TextDecoder();
  void (async()=>{
   let buffered='',id;
   for(;;){
    const {value,done}=await reader.read();
    if(done)return;
    buffered+=decoder.decode(value,{stream:true});
    for(let i;(i=buffered.indexOf('\n\n'))>=0;){
     const packet=buffered.slice(0,i);buffered=buffered.slice(i+2);
     const event=/^event: (welcome|snapshot)\ndata: (.+)$/.exec(packet);
     if(!event)continue;
     const frame=JSON.parse(event[2]);
     if(event[1]==='welcome'){id=frame.id;continue;}
     const at=performance.now(),p=frame.players.find(s=>s.id===id);
     q.trace={phase:frame.round?.phase,alive:p?.alive,x:p?.x,y:p?.y,ack:p?.ack,boost:p?.boost,
       world:frame.world,pop:frame.players.length,foods:frame.food.length,tick:frame.tick};
     if(q.trace.phase==='active'&&p?.alive){
      if(!active)active={x:p.x,y:p.y,foods:frame.food.length,world:frame.world};
      q.initial=active;
      if(q.run&&at<=q.run.end){
       if(q.run.prevTick!==null&&frame.tick>q.run.prevTick){
        q.run.snapshotGaps.push(at-q.run.prevAt);q.run.tickSkips+=Math.max(0,frame.tick-q.run.prevTick-1);
       }
       q.run.prevTick=frame.tick;q.run.prevAt=at;
       const sent=q.run.pending.get(p.ack);
       if(sent&&sent.boost===p.boost){
        q.run.ack.push(at-sent.at);
       }
       for(const seq of q.run.pending.keys())if(seq<=p.ack)q.run.pending.delete(seq);
      }
     }else if(q.run&&at<=q.run.end)q.run.lostActive=true;
    }
    if(buffered.length>65536)throw Error('fixture_buffer_bound');
   }
  })().catch(()=>{if(!q.closing)q.errors++;});
  return response;
 };
 q.start=()=>{
  if(q.run||q.trace?.phase!=='active'||!q.trace.alive||document.hidden)throw Error('fixture_not_active');
  const start=performance.now(),r=q.run={start,end:start+5000,previous:null,raf:[],snapshotGaps:[],
   tickSkips:0,ack:[],pending:new Map(),prevTick:null,prevAt:0,lostActive:false};
  const frame=ts=>{
   if(ts>r.end){r.done=true;return;}
   if(document.hidden)r.lostActive=true;
   if(ts>=r.start){if(r.previous!==null)r.raf.push(ts-r.previous);r.previous=ts;}
   requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
 };
})();
