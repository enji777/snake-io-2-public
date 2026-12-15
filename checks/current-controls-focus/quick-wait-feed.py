"""Loopback only: a silent Quick stream must not count as confirmed waiting."""
import json
import os
from pathlib import Path
from runpy import run_path
from playwright.sync_api import expect, sync_playwright
from run import actor, app

PAUSE_FEED=run_path(str(Path(__file__).with_name('leave-feed-stall.py')))['PAUSE_FEED']

def check(browser,origin,width):
    with actor(browser,origin,width) as (p,events):
        p.evaluate(PAUSE_FEED)
        p.locator('#quick').click()
        rooms=p.locator('#quick-rooms')
        elapsed=p.locator('#quick-elapsed')
        leave=p.locator('#leave')
        expect(rooms).to_be_visible()
        expect(elapsed).to_have_text('0:02',timeout=4000)
        room=p.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1')).room")
        p.evaluate('qaPauseFeed()')
        try:
            expect(rooms).to_be_hidden(timeout=2800)
            assert p.evaluate('navigator.onLine')
            assert leave.is_visible() and leave.is_enabled()
            stale_label=elapsed.text_content()
            p.evaluate("""()=>{window.quickSwitchPosts=0;
              const raw=window.fetch;
              window.fetch=(url,options)=>{
               if(typeof url==='string'&&url.endsWith('/leave-waiting'))window.quickSwitchPosts++;
               return raw(url,options);
              };
             }""")
            rooms.dispatch_event('click')
            assert p.evaluate('quickSwitchPosts')==0
        finally:
            p.evaluate('qaResumeFeed()')
        expect(rooms).to_be_visible(timeout=1600)
        expect(elapsed).to_have_text(stale_label,timeout=500)
        assert p.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1')).room")==room
        p.evaluate("r=>{window.qaControlsExpectedClosedStreams=new Set(['/room/'+r+'/stream'])}",room)
        leave.click()
        expect(p.locator('#lobby')).to_be_visible()
        assert events==['room','leave'],events
    return {'version':browser.version,'width':width,'pausedWhileSilent':True,'sameSeatContinued':True,'noShortcutPost':True}

if __name__=='__main__':
    with sync_playwright() as pw,app() as origin:
        for engine,env,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
            config={'executable_path':os.environ[env]} if os.getenv(env) else {}
            with getattr(pw,engine).launch(**config) as browser:
                print(json.dumps(check(browser,origin,width)),flush=True)
