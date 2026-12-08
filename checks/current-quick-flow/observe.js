(() => {
 const qa=window.QuickFlow={streams:{},inputs:[],leaves:[]};
 if(window.top!==window)return;
 const original=fetch.bind(window);
 window.fetch=async (input,init)=>{
  const response=await original(input,init);
  const target=new URL(typeof input==='string'?input:input.url,location.origin);
  if(target.origin!==location.origin)return response;
  if(/^\/room\/[A-HJ-NP-Z2-9]{6}\/leave$/.test(target.pathname)){
   void response.clone().json().then(body=>qa.leaves.push({path:target.pathname,status:response.status,body}),()=>{});
  }
  if(/^\/room\/[A-HJ-NP-Z2-9]{6}\/input$/.test(target.pathname)&&qa.inputs.length<1500){
   const body=JSON.parse(init.body);
   qa.inputs.push({path:target.pathname,status:response.status,seq:body.seq,boost:body.boost});
  }
  const m=/^\/room\/([A-HJ-NP-Z2-9]{6})\/stream$/.exec(target.pathname);
  if(!m||!response.ok||!response.body)return response;
  const trace={id:null,frames:[],closed:false};(qa.streams[m[1]]??=[]).push(trace);
  const reader=response.clone().body.getReader(), d=new TextDecoder();
  void (async()=>{
   let buffered='';
   try{
    for(;;){
     const {value,done}=await reader.read();
     if(done)break;
     buffered+=d.decode(value,{stream:true});
     if(buffered.length>65536)throw Error('sse_fixture_cap');
     for(let end;(end=buffered.indexOf('\n\n'))>=0;){
      const packet=buffered.slice(0,end);buffered=buffered.slice(end+2);
      const event=/^event: (welcome|snapshot)\ndata: (.+)$/.exec(packet);
      if(!event)continue;
      const frame=JSON.parse(event[2]);
      if(event[1]==='welcome')trace.id=frame.id;
      else if(trace.frames.length<1000)trace.frames.push({tick:frame.tick,arena:frame.arena,round:frame.round,
       players:frame.players.map(p=>({id:p.id,bot:p.bot===true,alive:p.alive,ack:p.ack,boost:p.boost}))});
     }
    }
   }catch{/* Closing the tested page may abort its stream. */}
   finally{trace.closed=true;}
  })();
  return response;
 };
})();
