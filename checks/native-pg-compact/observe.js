(() => {
 'use strict';
 const streams=[], inputs=[], capped=[];let firstToken,firstRoom,changed=0,resumes=0,admissions=0,attempt=0,touch=0;
 const native=window.fetch.bind(window), dec=()=>new TextDecoder(), enc=new TextEncoder();
 for(const event of ['pointerdown','pointermove'])document.addEventListener(event,e=>{
  if(e.isTrusted&&e.pointerType==='touch'&&e.target?.id==='board')touch++;
 },true);
 const textPrefix='event: snapshot\ndata: ';
 function observe(rec,bytes){
  const msg=bytes.slice(0,-2);
  if(!msg.startsWith(textPrefix))return bytes;
  const json=msg.slice(textPrefix.length),frame=JSON.parse(json);
  if(frame.round?.phase==='active'||frame.round?.phase==='finished'){
   if(rec.frames.length<1000)rec.frames.push({frame,bytes:enc.encode(bytes).byteLength});
   else capped.push(true);
  }
  if(frame.round?.phase==='active'&&frame.wire==='deltas8-v3'){
   rec.taggedActive++;
   if(INJECT&&changed===0&&rec.taggedActive===20){
    changed++;
    return textPrefix+JSON.stringify({...frame,food:'!'})+'\n\n';
   }
  }
  return bytes;
 }
 const collect=(src,rec,push)=>{
  const decoder=dec();let buffer='';
  return (async()=>{
   try{
    const reader=src.getReader();
    for(;;){
     const {value,done}=await reader.read();
     if(done){push?.();break;}
     buffer+=decoder.decode(value,{stream:true});
     for(let end;(end=buffer.indexOf('\n\n'))!==-1;){
      const packet=buffer.slice(0,end+2);buffer=buffer.slice(end+2);
      const measured=observe(rec,packet);
      push?.(enc.encode(measured));
     }
    }
   }catch(e){if(push)throw e;}
  })();
 };
 window.fetch=async (path,options)=>{
  const url=new URL(typeof path==='string'?path:path.url,location.origin);
  const local=url.origin===location.origin, uri=url.pathname;
  const stream=local&&/^\/room\/[A-HJ-NP-Z2-9]{6}\/stream$/.test(uri);
  if(local&&uri==='/room'&&options?.method==='POST')admissions++;
  if(local&&uri.endsWith('/resume'))resumes++;
  if(local&&uri.endsWith('/input')&&options?.method==='POST'){
   const body=JSON.parse(options.body),after=changed===1,trustedTouch=touch;
   const response=await native(path,options);
   const sequence=body.seq;
   if(Number.isSafeInteger(sequence)&&inputs.length<1000)inputs.push({sequence,after,trustedTouch,status:response.status});
   return response;
  }
  if(!stream)return native(path,options);
  const headers=new Headers(options?.headers), token=headers.get('authorization');
  if(attempt++===0){firstToken=token;firstRoom=uri;}
  const rec={offer:headers.get('x-snake-snapshot'),sameBearer:Boolean(token&&token===firstToken),
   samePath:uri===firstRoom, taggedActive:0,status:0,frames:[]};
  streams.push(rec);
  const response=await native(path,options);
  rec.status=response.status;
  if(!response.ok||!response.body)return response;
  if(!INJECT||rec.offer!=='deltas8-v3'){
   void collect(response.clone().body,rec);
   return response;
  }
  let ended=false;
  const signal=options.signal;
  const injected=new ReadableStream({
   start(controller){
    void collect(response.body,rec,data=>{
     if(ended)return;
     if(data)controller.enqueue(data);
     else{ended=true;controller.close();}
    }).catch(error=>{if(!ended&&!signal?.aborted)controller.error(error);});
   },
   cancel(){ended=true;}
  });
  return new Response(injected,{status:response.status,headers:response.headers});
 };
 window.wireFixture=()=>({streams,inputs,changed,resumes,admissions,touch,capped:capped.length>0});
})();
