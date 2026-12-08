"""Count actual Canvas body commands in a controlled synthetic eight-trail scene."""
import json
import os
from playwright.sync_api import sync_playwright
from run import actor,app,join

PROBE=r"""(() => {
 const p=CanvasRenderingContext2D.prototype, begin=p.beginPath, move=p.moveTo, line=p.lineTo, stroke=p.stroke;
 window.trailQA={counts:[], heights:[], current:0, firstX:null, firstY:null};
 p.beginPath=function(...args){
  if(this.canvas.id==='board'){window.trailQA.current=0;window.trailQA.firstX=null;window.trailQA.firstY=null;}
  return begin.apply(this,args);
 };
 p.moveTo=function(x,y){
  if(this.canvas.id==='board'&&window.trailQA.firstX===null){window.trailQA.firstX=x;window.trailQA.firstY=y;}
  return move.call(this,x,y);
 };
 p.lineTo=function(...args){
  if(this.canvas.id==='board')window.trailQA.current++;
  return line.apply(this,args);
 };
 p.stroke=function(...args){
  if(this.canvas.id==='board'&&this.lineWidth===20&&this.strokeStyle==='#11182a'&&window.trailQA.counts.length<10000){
   window.trailQA.counts.push(window.trailQA.current);
   // Predictive drawing may move the own head slightly; its lane
   // is isolated by x from the seven fixed fixture peers at x=830.
   window.trailQA.heights.push(window.trailQA.firstX<500?-1:Math.round(window.trailQA.firstY));
  }
  return stroke.apply(this,args);
 };
})();"""

def scene(browser,origin,width,fallback):
    with actor(browser,origin,width) as (page,events):
        page.add_init_script(PROBE)
        if fallback:
            def unversioned_previous_visual(route):
                reply=route.fetch(max_redirects=0)
                data=reply.text()
                match='export function makeTrailVisibility('
                assert data.count(match)==1
                route.fulfill(response=reply,body=data.replace(match,'export function oldVisualHasNoCulling('))
            page.route(origin+'/visual.js',unversioned_previous_visual)
        page.reload(wait_until='domcontentloaded')
        join(page,'RenderBoundsFixture','sandbox')
        page.wait_for_function('()=>qaControls.frame?.playersCount===8&&trailQA.counts.length>16')
        result=page.evaluate("""async() => {
          await new Promise(resolve=>requestAnimationFrame(()=>{
            trailQA.counts=[];trailQA.heights=[];resolve();
          }));
          let n=0;
          await new Promise(resolve=>{
            const paint=()=>{if(++n===30)resolve();else requestAnimationFrame(paint);};
            requestAnimationFrame(paint);
          });
          return {draws:trailQA.counts.length,segments:trailQA.counts.reduce((a,b)=>a+b,0),
                  bodyLines:[...new Set(trailQA.counts)],fixtureLaneIds:[...new Set(trailQA.heights)].sort((a,b)=>a-b)};
        }""")
        expected=8 if fallback or width>=720 else 2
        heads=result.pop('fixtureLaneIds')
        assert result=={'draws':expected*30,'segments':expected*30*108,'bodyLines':[108]},result
        assert heads==([-1,115,183,251,319,387,455,523] if expected==8 else [-1,115]),heads
        result['fixtureLaneIds']=heads
        assert events==['room']
        return result

if __name__=='__main__':
    with sync_playwright() as pw:
        rows={}
        for kind in os.getenv('QA_ENGINES','chromium,webkit').split(','):
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app('trail-viewport-fixture.mjs') as origin:
                rows[kind]={'version':browser.version,
                    'portraitFallback':scene(browser,origin,390,True),
                    'portraitCull':scene(browser,origin,390,False),
                    'fullDesktop':scene(browser,origin,1280,False)}
        print(json.dumps(rows,ensure_ascii=False),flush=True)
