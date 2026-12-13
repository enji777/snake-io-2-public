"""Loopback: real steering and heartbeat even without AbortSignal.any."""
import json
import math
import os
from pathlib import Path
import sys
from urllib.parse import urlsplit
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'current-controls-focus'))
from playwright.sync_api import expect, sync_playwright
from run import accepted,actor,app,frame,join

def check(browser,origin,width):
    with actor(browser,origin,width) as (page,mutations):
        page.evaluate("()=>{Object.defineProperty(AbortSignal,'any',{value:undefined,configurable:true});}")
        assert page.evaluate("typeof AbortSignal.any")=='undefined'
        acknowledged=[]
        page.on('response', lambda r: acknowledged.append(urlsplit(r.url).path)
                if r.ok and r.request.method=='POST' and urlsplit(r.url).path.endswith('/heartbeat') else None)
        code=join(page,'Compatibility','sandbox')
        accepted(page,lambda:page.locator('#board').press('ArrowUp'),False,
                 lambda c:math.isclose(c['angle'],-math.pi/2,abs_tol=1e-8))
        api='/room/'+code+'/heartbeat'
        # More acknowledged probes than the original first 3 s link deadline.
        for _ in range(6):
            if len(acknowledged)>=5:break
            page.wait_for_event('response',predicate=lambda r:urlsplit(r.url).path==api and r.ok,timeout=3200)
        assert len(acknowledged)>=5 and set(acknowledged)=={api},acknowledged
        assert mutations==['room'] and frame(page)['self'] is not None, mutations
        expect(page.locator('#status')).to_have_text('В сети')
        return dict(engine=browser.version,width=width,serverAcceptedTurn=True,heartbeatAcks=len(acknowledged))

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,name,width in [('chromium','CHROMIUM',1280),('webkit','QA_WEBKIT',390)]:
            if name in os.environ:
                with getattr(pw,kind).launch(executable_path=os.environ[name]) as browser,app() as origin:
                    rows.append(check(browser,origin,width))
        assert rows
        print(json.dumps(rows))
