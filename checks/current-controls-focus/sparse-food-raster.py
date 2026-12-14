"""Loopback Canvas proof: identical rays and no empty tint paths."""
from os import environ
from pathlib import Path
from playwright.sync_api import sync_playwright
from run import app

def fragment(src):
    start=src.index('export function drawFood(')
    return src[start:src.index('function wallImpactPoint',start)].replace('export function','function',1)

before=fragment(Path(environ['ORIGINAL_VISUAL']).read_text())
after=fragment(Path('online/public/visual.js').read_text())
with sync_playwright() as pw,app() as origin:
    for kind,key in [('chromium','CHROMIUM'),('webkit','QA_WEBKIT')]:
        with getattr(pw,kind).launch(executable_path=environ[key]) as browser:
            p=browser.new_page();p.goto(origin)
            report=p.evaluate("""()=>{
              const TAU=Math.PI*2,gems=['#ffd051','#ff75a9','#66e4ff','#b68aff','#aaf263'];
              const before=(()=>{__BEFORE__ return drawFood;})();
              const after=(()=>{__AFTER__ return drawFood;})();
              function run(fn,food,tints){
                const c=document.createElement('canvas');c.width=128;c.height=80;
                const g=c.getContext('2d',{willReadFrequently:true});
                g.fillStyle='#ff0000';g.fillRect(0,0,128,80);
                const fill=g.fill.bind(g);let calls=0;
                g.fill=(...args)=>{calls++;return fill(...args);};
                fn(g,food,128,80,tints);
                return {calls,pixels:g.getImageData(0,0,128,80).data};
              }
              const sample=(food,tints,expected)=>{
                const a=run(before,food,tints),b=run(after,food,tints);
                if(a.pixels.some((x,i)=>x!==b.pixels[i])||b.calls!==expected)
                  throw Error('different raster '+[a.calls,b.calls,expected]);
                return [a.calls,b.calls];
              };
              return {empty:sample([],null,0),one:sample([[40,40]],[3],3),
                overlapping:sample([[40,40],[43,42],[44,46]],[4,2,4],4),
                allTints:sample([[20,24],[40,24],[50,24],[60,24],[70,24]],[0,1,2,3,4],7)};
            }""".replace("__BEFORE__",before).replace("__AFTER__",after))
            print(kind,report,flush=True)
