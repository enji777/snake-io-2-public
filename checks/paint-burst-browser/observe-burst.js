(() => {
 let armed=false, open=false, done=false, rows=[], active=false;
 const evidence={marks:[],clears:0,rankSorts:0,active:false,done:false};
 const sort=Array.prototype.sort;
 Array.prototype.sort=function(...args){
  if(open&&String(new Error().stack).includes('scoreboardRows'))evidence.rankSorts++;
  return sort.apply(this,args);
 };
 window.observeFoodBurst=evidence; evidence.arm=()=>{armed=true;};
 const clear=CanvasRenderingContext2D.prototype.clearRect;
 CanvasRenderingContext2D.prototype.clearRect=function(x,y,w,h){
  if(open&&w===1024&&h===704)evidence.clears++;
  return clear.call(this,x,y,w,h);
 };
 const arc=CanvasRenderingContext2D.prototype.arc;
 CanvasRenderingContext2D.prototype.arc=function(x,y,...args){
  if(open&&y===69.25&&x>=71.25&&x<=78.25 && !evidence.marks.includes(x))evidence.marks.push(x);
  return arc.call(this,x,y,...args);
 };
 const nativeFetch=window.fetch;
 window.fetch=async function(url,...args){
  const res=await nativeFetch.call(this,url,...args);
  if(!res.ok||typeof url!=='string'||!url.endsWith('/stream')||!res.body)return res;
  let tail='';
  const body=res.body.pipeThrough(new TextDecoderStream()).pipeThrough(new TransformStream({
   async transform(text,out){
    tail+=text;
    let end;
    while((end=tail.indexOf('\n\n'))>=0){
     const event=tail.slice(0,end+2);tail=tail.slice(end+2);
     if(event.startsWith('event: snapshot\ndata: ')){
      const sample=JSON.parse(event.slice(event.indexOf('data: ')+6));
      if(sample.round?.phase==='active'){active=true;evidence.active=true;}
      if(armed&&!done&&active){
       if(sample.round?.phase!=='active')throw Error('fixture_no_active_round');
       sample.food=[[71.25+rows.length,69.25],...sample.food.slice(1)];
       sample.players=sample.players.map(p=>({...p,score:p.bot?10:rows.length===7?321:200}));
       rows.push('event: snapshot\ndata: '+JSON.stringify(sample)+'\n\n');
       if(rows.length===8){
        open=true;done=true;
        out.enqueue(rows.join(''));
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        open=false;evidence.score=document.querySelector('#scores .score-own')?.textContent;evidence.done=true;
       }
       continue;
      }
     }
     out.enqueue(event);
    }
   },
   flush(out){if(tail)out.enqueue(tail);}
  })).pipeThrough(new TextEncoderStream());
  return new Response(body,{status:res.status,statusText:res.statusText,headers:res.headers});
 };
})();
