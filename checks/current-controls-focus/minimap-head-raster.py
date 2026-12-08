"""Paired Chromium canvas rasters for the exact minimap and head paint functions."""
from pathlib import Path
import json
import os
from playwright.sync_api import sync_playwright
from run import app

def fragment(src):
    start=src.index('function minimap(view')
    stop=src.index('function render(now)',start)
    return src[start:stop]

def proof(page,origin,old,new):
    page.goto(origin)
    return page.evaluate("""async ({old,newSrc})=>{
      const {cameraView,cameraPoint}=await import('/motion.js');
      const {drawHead,drawTrainingMapPortals,drawTrainingMapPickups,portalColor}=await import('/visual.js');
      const defs=[{width:300,height:300,portrait:true,wide:false},{width:370,height:480,portrait:true,wide:true},
                  {width:1024,height:704,portrait:false,wide:true}];
      const out=[];
      for(const viewport of defs){
        const {width,height,wide}=viewport, worldW=wide?1536:1024,worldH=wide?1056:704;
        const world={width:worldW,height:worldH};
        const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
        const ctx=canvas.getContext('2d',{willReadFrequently:true});
        const before=(()=>{let minimapAnchor=0;const portalArrival=null,online=true,snapshot={round:{phase:"active"}};
          __RASTER_BEFORE__
          return minimap;})();
        const after=(()=>{let minimapAnchor=0;const portalArrival=null,online=true,snapshot={round:{phase:"active"}};
          __RASTER_AFTER__
          return minimap;})();
        const gates=[{id:'a',x:worldW*.3,y:worldH*.38},{id:'b',x:worldW*.66,y:worldH*.67}];
        const magnet={x:worldW*.24,y:worldH*.62},shield={x:worldW*.78,y:worldH*.28};
        let geom=null,anchorX=0;
        for(const method of ['fillRect','strokeRect','arc','fillText']){
          const real=ctx[method].bind(ctx);
          ctx[method]=(...args)=>{
            if(geom){
              if(!geom.length)anchorX=args[0];
              const i=method==='fillText'?1:0;
              const normalized=args.slice();normalized[i]=Math.round((args[i]-anchorX)*1e6)/1e6;
              geom.push([method,...normalized]);
            }
            return real(...args);
          };
        }
        const render=(map,own,quiet)=>{
          const v=cameraView(world,viewport,own);
          const sx=width/v.width,sy=height/v.height;
          ctx.setTransform(1,0,0,1,0,0);ctx.fillStyle='#102331';ctx.fillRect(0,0,width,height);
          ctx.setTransform(sx,0,0,sy,-v.x*sx,-v.y*sy);
          drawHead(ctx,{...own,heading:.25,color:'#4df5ab',own:true,boost:!quiet},quiet);
          geom=[];
          if(map)map(v,own,wide,true,wide?gates:null,magnet,shield);
          const projection=geom;geom=null;
          const px=(own.x-v.x)*sx,py=(own.y-v.y)*sy;
          const aim=cameraPoint(v,{left:0,top:0,width,height},px,py);
          if(Math.abs(aim.x-own.x)>1e-8||Math.abs(aim.y-own.y)>1e-8)throw Error('aim changed');
          return {v,px,py,projection,data:ctx.getImageData(0,0,width,height).data};
        };
        const delta=(a,b)=>{let diff=0;for(let i=0;i<a.length;i+=4)if(a[i]!=b[i]||a[i+1]!=b[i+1]||a[i+2]!=b[i+2])diff++;return diff;};
        const crop=({px,py,data})=>{
          const x=Math.floor(px)-5,y=Math.floor(py)-5,r=[];
          for(let row=0;row<11;row++)r.push(...data.slice((width*(y+row)+x)*4,(width*(y+row)+x+11)*4));
          return r;
        };
        const cut=(data,x,y,w,h)=>{
          const r=[];for(let row=0;row<h;row++)r.push(...data.slice((width*(y+row)+x)*4,(width*(y+row)+x+w)*4));
          return r;
        };
        const low={x:worldW*.5,y:worldH*.55};
        const edge={x:worldW-55,y:45};
        const mapW=wide&&!viewport.portrait?144:96,mapH=wide&&!viewport.portrait?99:64,inset=wide&&!viewport.portrait?14:11;
        for(const quiet of [false,true]){
          const reset=render(after,low,quiet),origin=render(before,low,quiet);
          if(delta(reset.data,origin.data)!==0)throw Error('usual position changed');
          const a=render(before,edge,quiet),b=render(after,edge,quiet),ref=render(null,edge,quiet);
          const lost=delta(crop(a),crop(ref)),restored=delta(crop(b),crop(ref));
          if(lost<115)throw Error('baseline did not obscure the head');
          if(old!==newSrc&&restored!==0)throw Error('head still obscured');
          if(old!==newSrc){
            if(a.projection.length<(wide?12:4)||JSON.stringify(a.projection)!==JSON.stringify(b.projection))
              throw Error('projected map geometry changed');
            const near={...edge,y:edge.y};
            const view=cameraView(world,viewport,near),sy=height/view.height;
            const yExit=inset+mapH+(wide?20:0)+Math.max(15,25*sy);
            near.y=(yExit+8)/sy;
            const held=render(after,near,quiet);
            if(held.py<=yExit||held.py>=yExit+18)throw Error('fixture missed hysteresis band');
            const leftBG=cut(held.data,inset,inset,3,3);
            if(delta(leftBG,cut(render(null,near,quiet).data,inset,inset,3,3))===0)throw Error('did not hold anchor');
            const cleared=render(after,low,quiet);
            if(delta(cleared.data,origin.data)!==0)throw Error('did not return to normal anchor');
          }
          out.push({width,height,quiet,lost,restored});
        }
      }
      return out;
    }""".replace("__RASTER_BEFORE__",old).replace("__RASTER_AFTER__",new),{'old':old,'newSrc':new})

if __name__=='__main__':
    source=Path('online/public/client.js').read_text()
    original=Path(os.environ['ORIGINAL_CLIENT']).read_text()
    with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app() as origin:
        page=browser.new_page()
        print(json.dumps({'chromium':browser.version,'raster':proof(page,origin,fragment(original),fragment(source))}),flush=True)
