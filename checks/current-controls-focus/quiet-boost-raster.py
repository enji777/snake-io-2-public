"""A static boost cue under reduced effects; the normal wake is pixel-identical."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
from run import app

old=Path(os.environ['ORIGINAL_VISUAL']).read_text()
with sync_playwright() as pw, app('public-short-lobby-fixture.mjs') as origin:
    for kind,key in [('chromium','CHROMIUM'),('webkit','QA_WEBKIT')]:
        with getattr(pw,kind).launch(executable_path=os.environ[key]) as browser:
            page=browser.new_page()
            page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
            page.route(origin+'/__baseline_visual.js',lambda r:r.fulfill(content_type='application/javascript',body=old))
            page.goto(origin+'/')
            result=page.evaluate("""async ()=>{
              const {drawHead:old}=await import('/__baseline_visual.js');
              const {drawHead,drawArena}=await import('/visual.js');
              const c=document.createElement('canvas');c.width=c.height=160;
              const g=c.getContext('2d',{willReadFrequently:true});
              const raster=(paint,head,reduced)=>{
                g.clearRect(0,0,160,160);
                drawArena(g,160,160,head.arena);
                paint(g,head,reduced);
                return g.getImageData(0,0,160,160).data;
              };
              const changed=(a,b)=>{
                const points=[];
                for(let i=0;i<a.length;i+=4){
                  if(a[i]!==b[i]||a[i+1]!==b[i+1]||a[i+2]!==b[i+2]||a[i+3]!==b[i+3])points.push([i/4%160,Math.floor(i/640)]);
                }
                return points;
              };
              const cases=[];
              for(const arena of ['night','ice'])for(const own of [true,false])for(let dir=0;dir<4;dir++){
                const heading=dir*Math.PI/2,dx=Math.cos(heading),dy=Math.sin(heading),
                  head={x:80,y:80,heading,own,boost:true,arena,color:'#65eb99'};
                const idle={...head,boost:false};
                const after=raster(drawHead,head,true);
                const before=raster(old,head,true);
                if(changed(before,raster(old,idle,true)).length!==0)throw Error('baseline unexpectedly shows a cue');
                if(changed(raster(drawHead,idle,true),before).length!==0)throw Error('quiet nonboosting changed');
                const diff=changed(before,after);
                if(diff.length<22||diff.length>120||diff.some(([x,y])=>{
                  const back=-((x-80)*dx+(y-80)*dy),cross=(x-80)*dy-(y-80)*dx;
                  return back<17||back>29||Math.abs(cross)>9;
                }))throw Error('cue absent or outside short bounds '+JSON.stringify([arena,own,dir,diff.length]));
                if(changed(raster(drawHead,head,false),raster(old,head,false)).length!==0)throw Error('normal wake changed');
                cases.push({arena,own,dir,pixels:diff.length});
              }
              return cases;
            }""")
            print(kind,len(result),min(item['pixels'] for item in result),max(item['pixels'] for item in result),flush=True)
