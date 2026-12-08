// Passive: watch native drawing geometry and browser-generated input,
// then call the prior observer and native renderer without modification.
(() => {
 const qa={draw:null,touches:[],orientations:[]};
 window.orientationQA=qa;
 const proto=CanvasRenderingContext2D.prototype, arc=proto.arc;
 proto.arc=function(x,y,r,...args){
  if(this.canvas.id==='board'&&r===13.2&&this.strokeStyle==='#fff5b4'){
   const {a,d,e,f}=this.getTransform();
   const rect=this.canvas.getBoundingClientRect();
   const sx=a*rect.width/this.canvas.width,sy=d*rect.height/this.canvas.height;
   qa.draw={x:rect.left+(a*x+e)*rect.width/this.canvas.width,y:rect.top+(d*y+f)*rect.height/this.canvas.height,
    sx,sy,width:innerWidth,height:innerHeight};
  }
  return arc.apply(this,[x,y,r,...args]);
 };
 document.addEventListener('pointerdown',event=>{
  if(event.isTrusted&&event.pointerType==='touch'&&event.target?.id==='board'&&qa.draw&&qa.touches.length<24){
   const q=qa.draw;
   qa.touches.push({angle:Math.atan2((event.clientY-q.y)/q.sy,(event.clientX-q.x)/q.sx),
    extent:Math.hypot((event.clientY-q.y)/q.sy,(event.clientX-q.x)/q.sx),width:innerWidth,height:innerHeight,
    currentDraw:q.width===innerWidth&&q.height===innerHeight});
  }
 },true);
 const note=e=>{if(qa.orientations.length<24)qa.orientations.push({
   type:e.type,trusted:e.isTrusted,width:innerWidth,height:innerHeight,angle:screen.orientation.angle
 });};
 screen.orientation.addEventListener('change',note);
 window.addEventListener('resize',note);
})();
