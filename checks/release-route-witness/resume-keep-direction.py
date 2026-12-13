"""Loopback: reloading a live arena does not replace its accepted turn with zero."""
import json
import math
import os
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'current-controls-focus'))
from playwright.sync_api import expect, sync_playwright
from run import accepted,actor,app,frame,join,press_record

def check(browser,origin,width,baseline=False):
    with actor(browser,origin,width) as (page,mutations):
        room=join(page,'ResumeTurn','sandbox')
        page.wait_for_function('()=>qaControls.frame?.self?.alive===true')
        page.locator('#board').focus()
        north=accepted(page,lambda:page.keyboard.press('ArrowUp'),False,
            lambda c:math.isclose(c['angle'],-math.pi/2,abs_tol=1e-8))
        page.evaluate("r=>{window.qaControlsExpectedClosedStreams=new Set(['/room/'+r+'/stream']);}",room)
        req=[]
        page.on('request',lambda r:req.append(press_record(r)) if press_record(r) else None)
        page.reload(wait_until='domcontentloaded')
        expect(page.locator('#room-code')).to_have_text(room)
        expect(page.locator('#status')).to_have_text('В сети')
        page.wait_for_function("previous=>qaControls.frame?.self?.ack>previous",arg=north['seq'],timeout=3500)
        first=req[0]
        if baseline:
            assert first['angle']==0 and frame(page)['self']['ack']>north['seq'],first
        else:
            assert math.isclose(first['angle'],north['angle'],abs_tol=1e-8),first
            assert first['boost'] is False
            accepted(page,lambda:page.locator('#board').press('ArrowRight'),False,lambda c:c['angle']==0)
        assert mutations==['room','resume'],mutations
        return dict(engine=browser.version,width=width,sameRoom=True,oldZero=baseline,acceptedTurnRetained=not baseline)

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,name,width in [('chromium','CHROMIUM',1280),('webkit','QA_WEBKIT',390)]:
            if name not in os.environ:continue
            with getattr(pw,kind).launch(executable_path=os.environ[name]) as browser,app() as origin:
                rows.append(check(browser,origin,width,os.getenv('QA_BASELINE')=='1'))
        print(json.dumps(rows))
