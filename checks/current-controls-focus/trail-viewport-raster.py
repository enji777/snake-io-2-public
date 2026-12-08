"""Actual canvas pixel regression for a trail crossing the view boundary."""
import hashlib
import json
import os
from playwright.sync_api import sync_playwright
from run import actor,app,join

PROBE=r"""(() => {
 const p=CanvasRenderingContext2D.prototype, draw=p.drawImage;
 window.rasterQA={matrix:null};
 p.drawImage=function(...args){
  if(this.canvas.id==='board' && args[0] instanceof HTMLCanvasElement
     && args[3]===1024 && args[4]===704)rasterQA.matrix=this.getTransform();
  return draw.apply(this,args);
 };
})();"""

def scene(browser,origin,fallback):
    with actor(browser,origin,390) as (page,events):
        page.add_init_script(PROBE)
        if fallback:
            def old_visual(route):
                reply=route.fetch(max_redirects=0)
                data=reply.text()
                match='export function makeTrailVisibility('
                assert data.count(match)==1
                route.fulfill(response=reply,body=data.replace(match,'export function oldVisualHasNoCulling('))
            page.route(origin+'/visual.js',old_visual)
        page.reload(wait_until='domcontentloaded')
        join(page,'RasterBoundaryGuest','sandbox')
        page.wait_for_function('()=>qaControls.frame?.playersCount===8&&rasterQA.matrix?.a>0')
        results=page.evaluate("""async() => {
         const canvas=document.querySelector('#board'),g=canvas.getContext('2d'),out=[];
         for(let n=0;n<8;n++){
           await new Promise(resolve=>requestAnimationFrame(resolve));
           const m=rasterQA.matrix;
           // World y≈115: only the long trail whose head is outside the
           // camera has visible pixels here. The own head/minimap are elsewhere.
           const x=Math.ceil(335*m.a+m.e),y=Math.ceil(101*m.d+m.f);
           const w=canvas.width-x,h=Math.floor(129*m.d+m.f)-y;
           if(x<0||y<0||w<20||h<5)throw new Error('fixture camera crop invalid');
           const image=g.getImageData(x,y,w,h);
           let snake=0;
           for(let i=0;i<image.data.length;i+=4)
             if(image.data[i]===145&&image.data[i+1]===187&&image.data[i+2]===215&&image.data[i+3]===255)snake++;
           out.push({width:w,height:h,snake,data:Array.from(image.data)});
         }
         return out;
        }""")
        out=[]
        for row in results:
            assert row['snake']>60,row['snake']
            out.append({'width':row['width'],'height':row['height'],'snakePixels':row['snake'],
                        'rgbaSHA256':hashlib.sha256(bytes(row['data'])).hexdigest()})
        assert len(out)==8 and all(x==out[0] for x in out),out
        assert events==['room']
        return out[0]

if __name__=='__main__':
    with sync_playwright() as pw:
        rows={}
        for kind in os.getenv('QA_ENGINES','chromium,webkit').split(','):
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app('trail-viewport-fixture.mjs') as origin:
                a,b=scene(browser,origin,True),scene(browser,origin,False)
                assert a==b,(a,b)
                rows[kind]={'engine':browser.version,'view':390,'samplesEach':8,'identicalEdgePixels':True,**a}
        print(json.dumps(rows,ensure_ascii=False),flush=True)
