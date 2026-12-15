"""Loopback: failure of optional arena-layer canvases must not stop visible play."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import accepted,actor,app,join
PROBE="""
(() => {
 const q=window.canvasAllocationQA={failed:0,frameFills:0,foodArcs:0};
 const get=HTMLCanvasElement.prototype.getContext;
 HTMLCanvasElement.prototype.getContext=function(type,...args){
   if(type==='2d'&&this.id!=='board'){q.failed++;return null;}
   return get.apply(this,[type,...args]);
 };
 const fill=CanvasRenderingContext2D.prototype.fillRect,arc=CanvasRenderingContext2D.prototype.arc;
 CanvasRenderingContext2D.prototype.fillRect=function(...args){
   if(this.canvas.id==='board'&&args[2]===1024&&args[3]===704)q.frameFills++;
   return fill.apply(this,args);
 };
 CanvasRenderingContext2D.prototype.arc=function(...args){
   if(this.canvas.id==='board'&&args[2]===6.6)q.foodArcs++;
   return arc.apply(this,args);
 };
})();
"""
def check(browser,origin,width):
    with actor(browser,origin,width,init_script=PROBE) as (p,events),actor(browser,origin,1280) as (peer,_):
        p.set_default_timeout(7000)
        room=join(p,'LowMemoryArena')
        join(peer,'Peer',friend=room)
        expect(p.locator('#round-start-roster-note')).to_have_text('Подключены: 2 из 2.')
        p.locator('#round-start').click()
        p.wait_for_function('()=>qaControls.frame?.phase==="active"&&qaControls.frame.self?.alive',timeout=6500)
        p.wait_for_function('()=>canvasAllocationQA.frameFills>2&&canvasAllocationQA.foodArcs>15',timeout=3500)
        assert p.evaluate('canvasAllocationQA.failed')==2
        board=p.locator('#board');board.focus()
        command=accepted(p,lambda:p.keyboard.press('ArrowDown'),False,lambda c:1.55<c['angle']<1.6)
        assert command['seq']>0
        attempts=p.evaluate('canvasAllocationQA.failed')
        p.set_viewport_size({'width':width+10,'height':650})
        p.wait_for_timeout(140)
        assert p.evaluate('canvasAllocationQA.failed')==attempts
        expect(p.locator('#status')).to_have_text('В сети')
        return dict(engine=browser.browser_type.name,width=width,offscreenDenied=True,boardAndFoodPainted=True,
                    steeringAcknowledged=True,noRepeatedAllocation=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        for engine,width,env in [('chromium',320,'CHROMIUM'),('webkit',390,'QA_WEBKIT')]:
            if engine not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            with getattr(pw,engine).launch(executable_path=os.environ[env]) as browser,app() as origin:
                print(json.dumps(check(browser,origin,width)),flush=True)
