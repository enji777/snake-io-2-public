"""Loopback raster: focus name is inside the camera even at its four visible edges."""
import os
from playwright.sync_api import sync_playwright
from run import app

with sync_playwright() as pw, app() as origin:
    for kind,key in [('chromium','CHROMIUM'),('webkit','QA_WEBKIT')]:
        with getattr(pw,kind).launch(executable_path=os.environ[key]) as browser:
            page=browser.new_page(viewport=dict(width=320,height=660))
            page.goto(origin)
            report=page.evaluate("""async()=>{
              const {drawFocusedSnakeLabel}=await import('/visual.js');
              const view={x:100,y:100,width:320,height:220}, canvas=document.createElement('canvas');
              canvas.width=320;canvas.height=220;
              const ctx=canvas.getContext('2d',{willReadFrequently:true});
              const traces=[];
              for(const [x,y] of [[101,102],[418,102],[102,318],[418,318]]){
                ctx.setTransform(1,0,0,1,-view.x,-view.y);ctx.clearRect(view.x,view.y,view.width,view.height);
                const badge=drawFocusedSnakeLabel(ctx,{x,y,own:true},'Длинный игровой ник',view);
                const row=ctx.getImageData(0,0,320,220).data;
                let lit=0,edge=0;
                for(let iy=0;iy<220;iy++)for(let ix=0;ix<320;ix++){
                  if(row[4*(iy*320+ix)+3]===0)continue;
                  lit++;if(ix===0||ix===319||iy===0||iy===219)edge++;
                }
                traces.push({y,lit,edge,...badge});
              }
              return traces;
            }""")
            assert len(report)==4 and all(r['lit']>1500 and r['edge']==0 and r['left']>=102 and r['right']<=418 for r in report),report
            assert all(r['top']>r['y'] if r['y']<150 else r['bottom']<r['y'] for r in report),report
            print(kind,'all four camera edges retain the whole painted label',flush=True)
