"""Loopback: actual canvas drawing, saved map preference, no automatic match."""
import os
import json
from playwright.sync_api import expect, sync_playwright
from run import actor, app

PROBE="""()=>{
 const real=CanvasRenderingContext2D.prototype.fillRect;
 // Use the browser's own normalization of the exact minimap fill.
 const scratch=document.createElement('canvas').getContext('2d');
 scratch.fillStyle='#0e1c25ec';
 const tint=scratch.fillStyle;
 window.mapPaints=0;
 CanvasRenderingContext2D.prototype.fillRect=function(x,y,w,h){
  if(this.canvas.id==='board'&&(w===96||w===144)&&this.fillStyle===tint)window.mapPaints++;
  return real.call(this,x,y,w,h);
 };
}"""

def scenario(browser,origin,width,touch):
    with actor(browser,origin,width,touch) as (page,events):
        page.evaluate("window.qaControlsClosing=true")
        setting=page.locator('#pref-minimap')
        summary=page.locator('#arcade-settings summary')
        click=lambda target: target.tap() if touch else target.click()
        page.evaluate("()=>localStorage.setItem('snake.preferences.v1',JSON.stringify({minimap:'bad',left:true}))")
        page.reload(wait_until='domcontentloaded')
        click(summary)
        expect(setting).to_have_value('auto')
        assert page.evaluate('document.documentElement.scrollWidth===innerWidth')
        if not touch:
            setting.select_option('always')
        else:
            setting.select_option('off')
        expected='off' if touch else 'always'
        assert page.evaluate("JSON.parse(localStorage.getItem('snake.preferences.v1'))")['minimap']==expected
        assert page.evaluate("JSON.parse(localStorage.getItem('snake.preferences.v1'))")['left'] is True
        assert not events
        page.reload(wait_until='domcontentloaded')
        page.evaluate("window.qaControlsClosing=true")
        click(summary)
        expect(setting).to_have_value(expected)
        click(summary)
        page.evaluate(PROBE)
        click(page.locator('#solo'))
        expect(page.locator('#status')).to_have_text('В сети')
        click(page.locator('#round-start'))
        page.wait_for_function('()=>qaControls.frame?.phase==="active"&&qaControls.frame.self?.alive')
        if touch:
            tick=page.evaluate('qaControls.frame.tick')
            page.wait_for_function('tick=>qaControls.frame.tick>=tick+8',arg=tick)
            assert page.evaluate('mapPaints')==0
        else:
            page.wait_for_function('()=>mapPaints>0')
        assert events==['room','start-round'],events
        print(json.dumps({'engine':browser.browser_type.name,'width':width,'restored':expected,
                          'mapPaints':page.evaluate('mapPaints'),'noAutoStart':True}),flush=True)

if __name__=='__main__':
    with sync_playwright() as pw,app() as origin:
        for engine,env in [('chromium','CHROMIUM'),('webkit','QA_WEBKIT')]:
            with getattr(pw,engine).launch(executable_path=os.environ[env]) as browser:
                scenario(browser,origin,1280,False)
                scenario(browser,origin,320,True)
