"""Actual canvas pixel witness of full vs cropped world layer compositing."""
import os,json
from pathlib import Path
from playwright.sync_api import sync_playwright
from run import app

src=Path('online/public/client.js').read_text()
fragment=src[src.index('function arenaLayerWindow('):src.index('function render(now)')]
PROBE="""async ()=>{
 const {drawArena,drawFood}=await import('/visual.js');
 __EXACT_LAYER_FUNCTIONS__
 const cv=(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;return c;};
 const cases=[
  {x:0,y:0,width:1024,height:704,pw:1024,ph:704},
  {x:.17,y:50.33,width:422.2,height:602.6,pw:320,ph:457},
  {x:200.4,y:123.9,width:658.9,height:412.44,pw:1024,ph:641},
  {x:561,y:124.31,width:463,height:579.69,pw:640,ph:801},
  {x:511.32,y:0,width:512.68,height:642.58,pw:390,ph:489},
  {x:188.36,y:170.52,width:640.66,height:350.22,pw:390,ph:213},
 ];
 const results=[];
 for(const scene of ['night','ice']){
  const w=1024,h=704,grid=cv(w,h),food=cv(w,h);
  drawArena(grid.getContext('2d'),w,h,scene);
  drawFood(food.getContext('2d'),Array.from({length:220},(_,i)=>[21+(i*83)%980,13+(i*61)%676]),w,h);
  for(const view of cases){
   const crop=arenaLayerWindow(view,w,h);
   const image=cropped=>{
    const canvas=cv(view.pw,view.ph),g=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
    const sx=canvas.width/view.width,sy=canvas.height/view.height;
    g.setTransform(sx,0,0,sy,-view.x*sx,-view.y*sy);
    for(const layer of [grid,food])drawArenaLayer(g,layer,w,h,cropped?crop:null);
    return g.getImageData(0,0,canvas.width,canvas.height).data;
   };
   const a=image(false),b=image(true);
   let count=0,max=0;
   for(let i=0;i<a.length;i++){const diff=Math.abs(a[i]-b[i]);if(diff)count++;if(diff>max)max=diff;}
   results.push({scene,backing:[view.pw,view.ph],sourceRatio:crop?+(crop.w*crop.h/(w*h)).toFixed(4):1,count,max});
  }
 }
 return results;
}"""

if __name__=='__main__':
    with sync_playwright() as pw,app() as origin:
        for engine,env in [('chromium','CHROMIUM'),('webkit','QA_WEBKIT')]:
            with getattr(pw,engine).launch(executable_path=os.environ[env]) as browser:
                page=browser.new_page()
                page.goto(origin)
                results=page.evaluate(PROBE.replace('__EXACT_LAYER_FUNCTIONS__',fragment))
                print(json.dumps({'engine':engine,'results':results}),flush=True)
                # WebKit can round a handful of filtered colors by one
                # channel value. This rejects visible seams or shifted pixels.
                for row in results:
                    width,height=row['backing']
                    assert row['max'] <= (0 if engine=='chromium' else 1),row
                    assert row['count']/(width*height*4) < .0001,row
                assert results[0]['sourceRatio']==1 and min(r['sourceRatio'] for r in results)<.4
