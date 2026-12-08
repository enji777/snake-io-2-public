import * as base from './baseline-visual.js';
import * as next from './visual.js';
const canvas=document.querySelector('canvas'),g=canvas.getContext('2d'),out=document.querySelector('pre');
const makeLayer=()=>{const c=document.createElement('canvas');c.width=1024;c.height=704;return c;};
const stage=makeLayer(),food=makeLayer(),dots=Array.from({length:120},(_,i)=>[20+(81*i)%984,20+(37*i)%664]);
const colors=['#7df0b6','#f6ac63','#84a9ff','#dd94ef'];
function fixture(v,index){
 const k=stage.getContext('2d'),d=food.getContext('2d');v.drawArena(k,1024,704,index%2?'ice':'night');v.drawFood(d,dots,1024,704);
 return time=>{
  g.setTransform(1,0,0,1,0,0);g.fillStyle='#13242b';g.fillRect(0,0,780,1040);
  g.setTransform(1.43,0,0,1.43,-280,0);
  g.drawImage(stage,0,0);g.drawImage(food,0,0);g.lineCap='round';g.lineJoin='round';
  for(let i=0;i<16;i++){
   const j=i%4,x=260+((i*71)%660)+Math.cos(time/570)*14,y=90+((i*71)%520)+Math.sin(time/570)*12;
   g.strokeStyle=colors[j];g.lineWidth=14;g.beginPath();g.moveTo(x,y);
   for(let p=1;p<=108;p++)g.lineTo(x-p*2,y+Math.sin(p/13+time/500)*8);
   g.stroke();v.drawHead(g,{x,y,heading:.25,color:colors[j],own:i===0,shield:i===2,boost:i%4===0},false);
  }
  if(Math.floor(time/300)%4===0)v.drawImpacts(g,[{x:516,y:305,color:'#a1f3bb',at:time-200}],time,false);
  if(time>2300){g.setTransform(1,0,0,1,0,0);g.fillStyle='#102228d5';g.fillRect(50,340,680,345);g.font='44px system-ui';g.fillStyle='#fff';g.fillText('Итоги раунда',150,450);}
 };
}
const run=(mod,arena)=>new Promise(resolve=>{
 const draw=fixture(mod,arena);let start,last;const frames=[],work=[];
 function step(at){
  if(start===undefined){start=at;last=at;}
  const t=at-start,s=performance.now();draw(t);const took=performance.now()-s;
  if(t>600){frames.push(at-last);work.push(took);}last=at;
  if(t>=3000)resolve({frames,work});else requestAnimationFrame(step);
 }
 requestAnimationFrame(step);
});
function report(r){const f=r.flatMap(x=>x.frames).sort((a,b)=>a-b),w=r.flatMap(x=>x.work).sort((a,b)=>a-b),pct=(arr,p)=>Math.round(arr[Math.ceil(p*arr.length)-1]*100)/100;
 return {samples:f.length,median:pct(f,.50),p95:pct(f,.95),over16_7:Math.round(f.filter(x=>x>16.7).length/f.length*1000)/10,workP95:pct(w,.95)};}
document.querySelector('button').onclick=async e=>{
 e.target.disabled=true;out.textContent='Измеряю…';
 const a=[],b=[];a.push(await run(base,0));b.push(await run(next,0));b.push(await run(next,1));a.push(await run(base,1));
 out.textContent=JSON.stringify({baseline:report(a),candidate:report(b)},null,2);e.target.disabled=false;
};
