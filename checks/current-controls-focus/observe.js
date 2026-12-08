// Evidence only; no event dispatch, control/clock override, or mutation.
(() => {
 const q={events:[],frame:null,count:0,errors:0};
 window.qaControls=q;
 const note=(event,kind=event.type)=>{if(q.events.length<160)
  q.events.push({kind,target:event.target?.id??'',trusted:event.isTrusted,hidden:document.hidden});
 };
 for(const name of ['pointerdown','pointercancel','lostpointercapture','touchend','focusin','keyup','visibilitychange'])
  document.addEventListener(name,note,true);
 window.addEventListener('blur',e=>note(e,'windowBlur'));
 window.addEventListener('focus',e=>note(e,'windowFocus'));
 const original=window.fetch;
 window.fetch=async(...args)=>{
  const response=await original.apply(window,args);
  const target=new URL(typeof args[0]==='string'?args[0]:args[0]?.url??'',location.origin);
  if(target.origin!==location.origin||!/^\/room\/[A-HJ-NP-Z2-9]{6}\/stream$/.test(target.pathname)||response.status!==200)return response;
  const reader=response.clone().body.getReader(),decoder=new TextDecoder();
  void (async()=>{
   let buffered='';
   for(;;){
    const {value,done}=await reader.read();
    if(done)return;
    buffered+=decoder.decode(value,{stream:true});
    for(;;){
     const n=buffered.indexOf('\n\n');
     if(n<0)break;
     const raw=buffered.slice(0,n);buffered=buffered.slice(n+2);
     if(!raw.startsWith('event: snapshot\ndata: '))continue;
     const data=JSON.parse(raw.slice('event: snapshot\ndata: '.length));
     const id=JSON.parse(sessionStorage.getItem('snake.resume.v1'))?.id;
     const own=data.players.find(row=>row.id===id);
     q.frame={tick:data.tick,phase:data.round?.phase??null,leftMs:data.round?.leftMs??null,world:data.world,playersCount:data.players.length,
      self:own?{ack:own.ack,x:own.x,y:own.y,alive:own.alive,boost:own.boost}:null};
     q.count++;
    }
    if(buffered.length>64*1024)throw Error('fixture_packet_too_large');
   }
  })().catch(()=>{
   // Context closure/aborted SSE is outside positive-game observations.
   if(!window.qaControlsClosing&&!window.qaControlsExpectedClosedStreams?.has(target.pathname))q.errors++;
  });
  return response;
 };
})();
