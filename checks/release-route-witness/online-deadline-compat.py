"""Loopback: a client without AbortSignal.timeout can read and play a room."""
import json
import os
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'current-controls-focus'))
from playwright.sync_api import expect, sync_playwright
from run import actor,app,join

def check(browser,origin,width):
    with actor(browser,origin,width) as (host,events),actor(browser,origin,1280) as (guest,_):
        host.add_init_script("Object.defineProperty(AbortSignal,'timeout',{value:undefined,configurable:true});")
        reg=host.request.post(origin+'/api/account/register',data={
            'username':'DeadlineFixture','password':'only-loopback-deadline-780'})
        assert reg.status==201
        host.reload(wait_until='domcontentloaded')
        assert host.evaluate("typeof AbortSignal.timeout")== 'undefined'
        expect(host.locator('#shell-player')).to_have_text('DeadlineFixture',timeout=2000)
        room=join(host,'DeadlineHost','timed')
        join(guest,'DeadlineGuest',friend=room)
        host.wait_for_function('()=>qaControls.frame?.playersCount===2',timeout=4500)
        expect(host.locator('#waiting-roster')).not_to_contain_text('Подключается')
        with host.expect_response(lambda r:r.url.endswith('/start-round'),timeout=4500) as start:
            host.locator('#round-start').click()
        assert start.value.ok
        host.wait_for_function('()=>qaControls.frame?.phase==="active"',timeout=4500)
        locator=host.evaluate("sessionStorage.getItem('snake.resume.v1')")
        host.evaluate("r=>{window.qaControlsExpectedClosedStreams=new Set(['/room/'+r+'/stream']);}",room)
        host.reload(wait_until='domcontentloaded')
        expect(host.locator('#room-code')).to_have_text(room,timeout=6500)
        expect(host.locator('#status')).to_have_text('В сети')
        assert host.evaluate("sessionStorage.getItem('snake.resume.v1')")==locator
        assert events==['room','start-round','resume'],events
        return dict(engine=browser.version,width=width,noStaticTimeout=True,profileRead=True,
                    actualRoundStarted=True,actualSameSeatResume=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,name,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
            if name in os.environ:
                with getattr(pw,kind).launch(executable_path=os.environ[name]) as browser,app() as origin:
                    rows.append(check(browser,origin,width))
        assert rows
        print(json.dumps(rows))
