"""A short minimap must not cover the focused snake's visible boost cue."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
from run import app

def fragment(src):
    return src[src.index('function minimap(view'):src.index('function canDrawArena()')]

baseline=fragment(Path(os.environ['ORIGINAL_CLIENT']).read_text())
candidate=fragment(Path('online/public/client.js').read_text())
with sync_playwright() as pw, app('public-short-lobby-fixture.mjs') as origin:
    for kind,key in [('chromium','CHROMIUM'),('webkit','QA_WEBKIT')]:
        with getattr(pw,kind).launch(executable_path=os.environ[key]) as browser:
            page=browser.new_page()
            page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
            page.goto(origin)
            result=page.evaluate("""async ()=>{
              const {drawHead}=await import('/visual.js');
              const width=300,height=300,worldW=300,worldH=300;
              const view={x:0,y:0,width,height,portrait:true},viewport={width,height};
              const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
              const ctx=canvas.getContext('2d',{willReadFrequently:true});
              const drawTrainingMapPortals=null,drawTrainingMapPickups=null;
              const mapOld=()=>{let minimapAnchor=0; __OLD__ return minimap;};
              const mapNew=()=>{let minimapAnchor=0; __NEW__ return minimap;};
              const rows=[];
              for(const quiet of [true,false]){
                const head={x:175,y:42,heading:Math.PI,color:'#56e5a0',boost:true,own:true,arena:'night'};
                const label={left:156,right:192,top:21,bottom:40};
                const pixel=(x,y)=>Array.from(ctx.getImageData(x,y,1,1).data);
                const scene=(map,boost)=>{
                  ctx.setTransform(1,0,0,1,0,0);ctx.fillStyle='#203b51';ctx.fillRect(0,0,width,height);
                  drawHead(ctx,{...head,boost},quiet);
                  const cue=pixel(199,quiet?42:31);
                  if(map)map(view,head,false,true,null,null,null,null,false,null,label,'night',boost?head:null,quiet);
                  return {cue,end:pixel(199,quiet?42:31),left:pixel(12,12),right:pixel(286,12)};
                };
                const same=(a,b)=>a.join()===b.join();
                const old=scene(mapOld(),true),after=scene(mapNew(),true),idle=scene(mapNew(),false);
                const noMap=scene(null,true);
                if(same(noMap.cue,[32,59,81,255])||same(old.cue,old.end))throw Error('fixture missed real cue eclipse '+JSON.stringify(old));
                if(!same(after.cue,after.end)||same(old.left,after.left)||same(old.right,after.right))throw Error('minimap retained overlap '+JSON.stringify(after));
                if(!same(old.left,idle.left)||!same(old.right,idle.right))throw Error('idle map moved');
                rows.push({quiet,old:old.end,candidate:after.end});
              }
              return rows;
            }""".replace('__OLD__',baseline).replace('__NEW__',candidate))
            print(kind,result,flush=True)
