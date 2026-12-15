"""Loopback only: stale waiting/finished room feeds gate commands, not results."""
import json
import os
from pathlib import Path
from runpy import run_path
from playwright.sync_api import expect, sync_playwright
from run import actor, app, join, result_list

PAUSE_FEED=run_path(str(Path(__file__).with_name('leave-feed-stall.py')))['PAUSE_FEED']

def check(browser,origin,width):
    with actor(browser,origin,width) as (a,events),actor(browser,origin,1280) as (b,peer_events):
        a.evaluate(PAUSE_FEED)
        b.evaluate(PAUSE_FEED)
        room=join(a,'IdleHost')
        join(b,'IdlePeer',friend=room)
        starts=a.locator('#round-start')
        ready=b.locator('#room-ready-toggle')
        ready_posts=[]
        b.on('request',lambda r: ready_posts.append(1) if r.method=='POST' and r.url.endswith('/ready') else None)
        expect(starts).to_be_enabled()
        expect(ready).to_be_visible()
        starts.focus()
        ready.focus()
        for p in (a,b):
            p.evaluate('qaPauseFeed()')
        try:
            for p in (a,b):
                expect(p.locator('#status')).to_have_text('Проверяю связь…',timeout=2500)
                expect(p.locator('#waiting-roster-title')).to_contain_text('связь не подтверждена')
                assert p.evaluate('navigator.onLine')
            expect(starts).to_be_disabled()
            expect(ready).to_be_hidden()
            for p in (a,b):expect(p.locator('#board')).to_be_focused()
            b.locator('#leave').focus()
            starts.dispatch_event('click')
            ready.dispatch_event('click')
            assert events.count('start-round')==0 and not ready_posts
        finally:
            for p in (a,b):
                p.evaluate('qaResumeFeed()')
        for p in (a,b):
            expect(p.locator('#status')).to_have_text('В сети')
            expect(p.locator('#waiting-roster-title')).to_contain_text('В комнате: 2')
        expect(starts).to_be_focused()
        expect(b.locator('#leave')).to_be_focused()
        expect(starts).to_be_enabled()
        ready.click()
        expect(ready).to_have_attribute('aria-pressed','true')
        starts.click()
        for p in (a,b):
            p.wait_for_function('()=>qaControls.frame?.phase==="finished"',timeout=22500)
        before=result_list(a)
        assert before and len(before)==2
        starts.focus()
        a.evaluate('qaPauseFeed()')
        try:
            expect(a.locator('#status')).to_have_text('Проверяю связь…',timeout=2500)
            expect(starts).to_be_disabled()
            expect(a.locator('#round-results')).to_be_visible()
            expect(a.locator('#board')).to_be_focused()
            assert result_list(a)==before
            starts.dispatch_event('click')
            assert events.count('start-round')==1
        finally:
            a.evaluate('qaResumeFeed()')
        expect(a.locator('#status')).to_have_text('В сети')
        expect(starts).to_be_enabled()
        expect(starts).to_be_focused()
        assert result_list(a)==before
        assert len(ready_posts)==1
    return {'version':browser.version,'width':width,'waitingActionsParked':True,'finalKept':True,'freshFrameRestored':True,'sameFocusRestored':True,'manualFocusRespected':True}

if __name__=='__main__':
    engine=os.getenv('QA_ENGINE','chromium')
    env,width=('CHROMIUM',320) if engine=='chromium' else ('QA_WEBKIT',390)
    config={'executable_path':os.environ[env]} if os.getenv(env) else {}
    with sync_playwright() as pw,app() as origin,getattr(pw,engine).launch(**config) as browser:
        print(json.dumps(check(browser,origin,width)),flush=True)
