"""Count coordinate string creation and food repaints on genuine local frames."""
import json,os
from playwright.sync_api import sync_playwright
from run import actor,app,join,safe_heading

OBS="""()=>{
 const data=window.foodCacheQa={coordinateJoins:0,layerRepaints:0};
 const join=Array.prototype.join;
 Array.prototype.join=function(delimiter){
   if(delimiter===','&&this.length===2&&Number.isFinite(this[0])&&Number.isFinite(this[1]))data.coordinateJoins++;
   return join.call(this,delimiter);
 };
 const clear=CanvasRenderingContext2D.prototype.clearRect;
 CanvasRenderingContext2D.prototype.clearRect=function(...args){
   if(!this.canvas.id && args[2]===1024 && args[3]===704)data.layerRepaints++;
   return clear.apply(this,args);
 };
}"""

with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app('pickup-fixture.mjs') as origin:
    with actor(browser,origin,320,True) as (page,events):
        join(page,'CachePickup',touch=True)
        page.wait_for_function('()=>qaControls.count>=3')
        page.evaluate(OBS)
        start=page.evaluate('qaControls.count')
        page.wait_for_function('n=>qaControls.count>=n+12 && qaControls.frame?.phase==="waiting"',arg=start)
        waiting=page.evaluate('({...foodCacheQa})')
        page.locator('#round-start').tap()
        page.wait_for_function('()=>qaControls.frame?.phase==="active"')
        safe_heading(page)
        page.wait_for_function("()=>Number(document.getElementById('score').textContent)>0")
        start=page.evaluate('qaControls.count')
        page.wait_for_function('n=>qaControls.count>=n+12',arg=start)
        after=page.evaluate('({...foodCacheQa})')
        assert waiting['layerRepaints']==0 and after['layerRepaints']>=1,(waiting,after)
        assert events==['room','start-round'],events
        if os.getenv('QA_BASELINE')=='1':
            assert waiting['coordinateJoins']>=120 and after['coordinateJoins']>waiting['coordinateJoins'],(waiting,after)
        else:
            assert after['coordinateJoins']==0,(waiting,after)
        print(json.dumps(dict(browser=browser.version,width=320,waiting=waiting,postPickup=after,normalScoreChange=True)))
