"""Synthetic tails, actual pixels of the unmodified candidate Canvas renderer."""
import base64,json,os
from pathlib import Path
from playwright.sync_api import sync_playwright
from run import actor,app,join
PROBE=r"""(() => {
 const p=CanvasRenderingContext2D.prototype, draw=p.drawImage, read=p.getImageData;
 let current=null;
 window.tailQA={read:()=>{
   const q=current,g=document.querySelector('#board').getContext('2d');
   if(!q)return null;
   const {image,raw}=q, final=read.call(g,0,0,image.width,image.height);
   const fun=(r,g,b)=>[r,g,b].map(n=>n/255).map(x=>x<=.04045?x/12.92:Math.pow((x+.055)/1.055,2.4));
   const lum=(image,i)=>fun(image.data[i],image.data[i+1],image.data[i+2]).reduce((s,n,j)=>s+n*[.2126,.7152,.0722][j],0);
   const ratio=(a,b)=>(Math.max(a,b)+.05)/(Math.min(a,b)+.05);
   const per=(y)=>[395,463,521,579].map(wx=>{
     const x=Math.round(wx*raw.a+raw.e),cy=y*raw.d+raw.f;
     const c=Math.floor(cy);
     if(x<=0||x>=image.width||c<12||c>=image.height-12)return null;
     const i=(c*image.width+x)*4;
     const changed=(j)=>final.data[j]!==image.data[j]||final.data[j+1]!==image.data[j+1]||final.data[j+2]!==image.data[j+2];
     const band=[];
     for(let row=c-12;row<=c+12;row++){
       const j=(row*image.width+x)*4;
       if(changed(j))band.push({offset:+((row+.5-cy)/raw.d).toFixed(2),ratio:+ratio(lum(image,j),lum(final,j)).toFixed(2)});
     }
     return {center:+ratio(lum(image,i),lum(final,i)).toFixed(2),best:+Math.max(1,...band.map(v=>v.ratio)).toFixed(2),band};
   });
   return {scale:[raw.a,raw.d],width:image.width,height:image.height,rows:Array.from({length:8},(_,i)=>per(148+i*54)),
     png:g.canvas.toDataURL('image/png')};
 }};
 p.drawImage=function(...args){
  const out=draw.apply(this,args);
  if(this.canvas.id==='board' && args[0] instanceof HTMLCanvasElement && args[3]===1024 && args[4]===704 ){
    current={raw:this.getTransform(),image:read.call(this,0,0,this.canvas.width,this.canvas.height)};
  }
  return out;
 };
})();"""
kind=os.environ['QA_ENGINE']
root=Path(os.environ['QA_OUT']);root.mkdir(exist_ok=True)
opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
with sync_playwright() as pw,getattr(pw,kind).launch(**opts) as browser,app('tail-contrast-fixture.mjs') as origin:
    out=[]
    for width in [320,390,1280]:
        for arena in ['night','ice']:
            with actor(browser,origin,width,touch=width<400) as (page,events):
                page.add_init_script(PROBE)
                if width==320:page.emulate_media(reduced_motion='reduce')
                page.reload(wait_until='domcontentloaded')
                page.locator('details.game-options > summary').click()
                page.locator('[name=arena]').select_option(arena)
                join(page,'TailColors','sandbox',touch=width<400)
                page.wait_for_function('()=>qaControls.frame?.playersCount===8')
                result=page.evaluate('async()=>{await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return tailQA.read()}')
                assert result and all(any(v and v['band'] for v in row) for row in result['rows'])
                assert events==['room']
                (root/f'{kind}-{width}-{arena}.png').write_bytes(base64.b64decode(result.pop('png').split(',')[1]))
                out.append(dict(engine=browser.version,viewportWidth=width,arena=arena,reduced=width==320,**result))
    print(json.dumps(out),flush=True)
