"""Loopback: the server can advance while offscreen canvas raster work waits."""
import json,os
from playwright.sync_api import sync_playwright
from run import actor,app,join

PROBE="""()=>{
 const data=window.parkedFoodQa={repaints:0};
 const clear=CanvasRenderingContext2D.prototype.clearRect;
 CanvasRenderingContext2D.prototype.clearRect=function(...args){
   if(!this.canvas.id && args[2]===1024 && args[3]===704)data.repaints++;
   return clear.apply(this,args);
 };
}"""

with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app('pickup-fixture.mjs') as origin:
    with actor(browser,origin,390,True) as (page,events):
        join(page,'ParkedFood',touch=True)
        page.wait_for_function('()=>qaControls.count>=3')
        page.evaluate(PROBE)
        page.locator('#round-start').tap()
        page.evaluate("()=>dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))")
        page.wait_for_function("()=>Number(document.getElementById('score').textContent)>0")
        assert page.evaluate('qaControls.frame?.phase')=='active'
        paused=page.evaluate('parkedFoodQa.repaints')
        page.evaluate("()=>dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))")
        page.wait_for_function('()=>parkedFoodQa.repaints>=1')
        resumed=page.evaluate('parkedFoodQa.repaints')
        assert events==['room','start-round'],events
        if os.getenv('QA_BASELINE')=='1':assert paused>=1
        else:assert paused==0 and resumed>=1
        print(json.dumps(dict(browser=browser.version,width=390,parkedLayerRepaints=paused,afterReturn=resumed,
                              realPickupWhileParked=True,injectedLifecycle=True)))
