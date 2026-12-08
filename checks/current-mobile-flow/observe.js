(() => {
 'use strict';
 const qa=window.FlowQA={rooms:{},mintStrokes:0};
 if(window.top!==window)return;
 const native=window.fetch.bind(window);
 window.fetch=async (input,init)=>{
  const response=await native(input,init);
  const target=new URL(typeof input==='string'?input:input.url,location.origin);
  const m=target.origin===location.origin&&/^\/room\/([A-HJ-NP-Z2-9]{6})\/stream$/.exec(target.pathname);
  if(!m||!response.ok||!response.body)return response;
  const trace={seat:null,frames:[]};
  (qa.rooms[m[1]]??=[]).push(trace);
  const reader=response.clone().body.getReader(), d=new TextDecoder();
  void (async()=>{
   let pending='';
   try{
    for(;;){
     const {value,done}=await reader.read();
     if(done)break;
     pending+=d.decode(value,{stream:true});
     if(pending.length>65536)throw Error('fixture_sse_limit');
     for(let end;(end=pending.indexOf('\n\n'))>=0;){
      const packet=pending.slice(0,end);pending=pending.slice(end+2);
      const event=/^event: (welcome|snapshot)\ndata: (.+)$/.exec(packet);
      if(!event)continue;
      const frame=JSON.parse(event[2]);
      if(event[1]==='welcome')trace.seat=frame.id;
      else if(trace.frames.length<2000){
       const own=frame.players.find(x=>x.id===trace.seat);
       trace.frames.push({tick:frame.tick,own,round:frame.round,count:frame.players.length});
      }
     }
    }
   }catch{/* Closing the tested page aborts its stream. */}
  })();
  return response;
 };
 const proto=CanvasRenderingContext2D.prototype, stroke=proto.stroke;
 proto.stroke=function(...args){
  if(this.canvas.id==='board'&&this.strokeStyle==='#55f3a5'&&this.lineWidth===14)qa.mintStrokes++;
  return stroke.apply(this,args);
 };
})();
