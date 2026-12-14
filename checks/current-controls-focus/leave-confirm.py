"""Loopback browsers: protect active ordinary exits, let the match continue."""
import json
import os
from playwright.sync_api import expect,sync_playwright
from run import actor,app,frame,join,safe_heading


def check(browser,origin,width):
    with actor(browser,origin,width) as (a,events),actor(browser,origin,1280) as (b,peer_events):
        room=join(a,'LeaveChoice')
        join(b,'LeavePeer',friend=room)
        ready=b.locator('#room-ready-toggle')
        ready.click()
        expect(ready).to_have_attribute('aria-pressed','true')
        start=a.locator('#round-start')
        expect(start).to_be_enabled()
        start.click()
        for p in (a,b):
            p.wait_for_function('()=>qaControls.frame?.phase==="active"&&qaControls.frame.self?.alive')
            safe_heading(p)
        original=a.evaluate("sessionStorage.getItem('snake.resume.v1')")
        warn=a.locator('#leave-confirm')
        button=a.locator('#leave')
        leave=lambda:events.count('leave')
        count=leave()
        def expect_stream_close(room):
            a.evaluate("r=>{window.qaControlsExpectedClosedStreams??=new Set();window.qaControlsExpectedClosedStreams.add('/room/'+r+'/stream')}",room)

        button.click()
        expect(warn).to_be_visible()
        expect(a.locator('#leave-cancel')).to_be_focused()
        assert a.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        before=frame(b)['tick']
        b.wait_for_function('tick=>qaControls.frame?.phase==="active"&&qaControls.frame.tick>tick+4',arg=before)
        a.keyboard.press('Escape')
        expect(warn).to_be_hidden()
        assert leave()==count and original==a.evaluate("sessionStorage.getItem('snake.resume.v1')")
        button.click()
        expect(warn).to_be_visible()
        expect_stream_close(room)
        a.locator('#leave-accept').click()
        expect(a.locator('#lobby')).to_be_visible()
        expect(warn).to_be_hidden()
        assert leave()==count+1
        assert frame(b)['phase']=='active'
        assert peer_events==['room']
        join(a,'LeaveTraining','training')
        expect(a.locator('#room-code')).not_to_have_text(room)
        lesson=a.locator('#room-code').inner_text()
        a.locator('#round-start').click()
        a.wait_for_function('()=>qaControls.frame?.phase==="active"&&qaControls.frame.self?.alive')
        expect_stream_close(lesson)
        a.locator('#leave').click()
        expect(warn).to_be_hidden()
        expect(a.locator('#lobby')).to_be_visible()
        assert leave()==count+2
    return {'version':browser.version,'width':width,'cancelSendsNothing':True,'peerContinues':True,
            'confirmSendsExactlyOne':True,'trainingImmediateExit':True}

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,width in [('chromium',390),('webkit',768)]:
            executable=os.environ.get(kind.upper())
            config={'executable_path':executable} if executable else {}
            with getattr(pw,kind).launch(**config) as browser,app() as origin:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows),flush=True)
