"""Repaint real cached arena/food modules under cameraView; deterministic render only."""
import base64, json, os
from pathlib import Path
from playwright.sync_api import sync_playwright
from run import app

PROBE=r"""async({width,dpr,arena})=>{
 const {drawFood,drawArena}=await import('/visual.js'),{cameraView}=await import('/motion.js');
 const w=1024,h=704,cssH=width*h/w;
 const make=(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;return c;};
 const out=make(Math.min(w,Math.round(width*dpr)),Math.min(1250,Math.round(cssH*dpr)));
 const bg=make(w,h),food=make(w,h),g=out.getContext('2d',{willReadFrequently:true});
 const camera=cameraView({width:w,height:h},{width,height:cssH,portrait:width<400},{x:530,y:366});
 const sx=out.width/camera.width,sy=out.height/camera.height;
 drawArena(bg.getContext('2d'),w,h,arena);
 g.setTransform(sx,0,0,sy,-camera.x*sx,-camera.y*sy);
 g.drawImage(bg,0,0,w,h);
 const read=()=>g.getImageData(0,0,out.width,out.height).data;
 const base=read();
 // Default food uses (x+7*y)%5. Each row uses all five ordinary colors
 // across middle and center; the third row crosses the decoration grid.
 const pellets=[[[315,306],[390,308],[463,309],[538,310],[613,311]],
                [[368,368],[429,368],[490,368],[551,368],[612,368]],
                [[365,412],[426,412],[487,412],[548,412],[609,412]]].flat();
 drawFood(food.getContext('2d'),pellets,w,h);
 g.drawImage(food,0,0,w,h);
 const over=read();
 const lum=(p,i)=>[.2126,.7152,.0722].reduce((s,c,j)=>{const v=p[i+j]/255;
   return s+c*(v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4));},0);
 const score=pellets.map(([wx,wy])=>{
   const cx=(wx-camera.x)*sx,cy=(wy-camera.y)*sy,annulus=[];
   for(let y=Math.floor(cy-8*sy);y<=Math.ceil(cy+8*sy);y++)for(let x=Math.floor(cx-8*sx);x<=Math.ceil(cx+8*sx);x++){
     if(x<=0||x>=out.width||y<=0||y>=out.height)continue;
     const r=Math.hypot((x+.5-cx)/sx,(y+.5-cy)/sy);
     if(r<5||r>7)continue;
     const i=(y*out.width+x)*4;annulus.push((lum(base,i)+.05)/(lum(over,i)+.05));
   }
   const i=(Math.floor(cy)*out.width+Math.floor(cx))*4;
   if(!annulus.length||i<0||i>=over.length)throw Error('sample_outside_camera');
   return {tint:(wx+7*wy)%5,peak:+Math.max(...annulus).toFixed(2),solidPixels:annulus.filter(c=>c>=2.4).length,
     center:Array.from(over.slice(i,i+3))};
 });
 return {arena,width,dpr,sx,score,png:out.toDataURL('image/png')};
}"""

if __name__=='__main__':
    root=Path(os.environ['QA_OUT']);root.mkdir(exist_ok=True)
    reference=os.getenv('QA_BASELINE_JSON')
    baseline={(r['engine'],r['width'],r['dpr'],r['arena']):r for r in json.loads(Path(reference).read_text())} if reference else {}
    with sync_playwright() as pw,app() as origin:
        rows=[]
        for kind in os.getenv('QA_ENGINES','chromium,webkit').split(','):
            path=os.environ.get('CHROMIUM' if kind=='chromium' else 'QA_WEBKIT')
            opts={'executable_path':path} if path else {}
            with getattr(pw,kind).launch(**opts) as browser:
                page=browser.new_page()
                page.goto(origin+'/',wait_until='domcontentloaded')
                for width,dpr in [(302,1),(302,2),(372,2),(1024,1)]:
                    for arena in ('ice','night'):
                        r=page.evaluate(PROBE,dict(width=width,dpr=dpr,arena=arena))
                        assert len({p['tint'] for p in r['score']})==5
                        assert all(p['solidPixels']>0 for p in r['score']),(kind,width,dpr,arena,r['score'])
                        previous=baseline.get((kind,width,dpr,arena))
                        if previous:
                            assert [p['center'] for p in r['score']]==[p['center'] for p in previous['score']]
                        (root/f'{kind}-{width}-{dpr}-{arena}.png').write_bytes(base64.b64decode(r.pop('png').split(',')[1]))
                        rows.append(dict(engine=kind,**r))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
