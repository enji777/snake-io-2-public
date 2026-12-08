"""Actual signed/guest timed match, failed pinned load and manual recovery."""
import json
import os
from pathlib import Path
import re
import sys
import time
from playwright.sync_api import expect, sync_playwright
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'checks/current-controls-focus'))
from run import accepted,actor,app,frame,join,result_list,safe_heading
FIXTURE=Path(__file__).with_name('resume-fixture.mjs')

def read_reward(page,origin):
    deadline=time.monotonic()+5
    while time.monotonic()<deadline:
        r=page.request.get(origin+'/api/account/me')
        assert r.status==200
        data=r.json()
        if data['balance']==110 and len(data['recentMatches'])==1:
            assert data['recentMatches'][0]['coins']==10
            return
        assert data['balance']==100 and not data['recentMatches']
        page.wait_for_timeout(120)
    raise AssertionError('reward readback did not settle')

def check(browser,origin,width):
    with actor(browser,origin,width) as (first,events),actor(browser,origin,1280) as (peer,peer_events):
        a=first.request.post(origin+'/api/account/register',data={
            'username':'PinnedResumeQA','password':'standalone-synthetic-resume-071'})
        assert a.status==201
        room=join(first,'PinnedResumeQA')
        join(peer,'GuestContinues',friend=room)
        previous=first.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1'))")
        first.locator('#round-start').click()
        for p in (first,peer):
            p.wait_for_function('()=>qaControls.frame?.phase==="active"&&qaControls.frame.self?.alive')
            safe_heading(p)
        before=frame(peer)['tick']
        match_request=re.compile(re.escape(origin)+r'/_snake-ui/[0-9a-f]{32}/motion\.js$')
        intercept=lambda route:route.fulfill(status=404,content_type='text/plain',body='Fixture stale asset')
        first.route(match_request,intercept)
        first.reload(wait_until='load')
        notice=first.locator('#bundle-load-notice')
        expect(notice).to_contain_text('не ставится на паузу')
        expect(notice).to_be_visible()
        assert first.locator('main').evaluate('e=>e.inert')
        assert events==['room','start-round']
        peer.wait_for_function('t=>qaControls.frame?.phase==="active"&&qaControls.frame.tick>t+3',arg=before)
        first.unroute(match_request,intercept)
        with first.expect_navigation(wait_until='domcontentloaded'):
            notice.get_by_role('link',name='обнови страницу').click()
        expect(first.locator('#status')).to_have_text('В сети',timeout=6500)
        expect(first.locator('#room-code')).to_have_text(room)
        assert first.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1'))")==previous
        first.wait_for_function('()=>qaControls.frame?.phase==="active"&&qaControls.frame.self?.alive')
        safe_heading(first)
        accepted(first,lambda:first.keyboard.down('Space'),True)
        accepted(first,lambda:first.keyboard.up('Space'),False)
        for p in (first,peer):
            p.wait_for_function('()=>qaControls.frame?.phase==="finished"',timeout=17000)
            expect(p.locator('#round-results li')).to_have_count(2)
        assert result_list(first)==result_list(peer)
        assert events==['room','start-round','resume'] and peer_events==['room']
        read_reward(first,origin)
        assert peer.request.get(origin+'/api/account/me').status==401
        first.reload(wait_until='domcontentloaded')
        expect(first.locator('#round-results li')).to_have_count(2,timeout=6500)
        read_reward(first,origin)
        assert events==['room','start-round','resume','resume']
        return {'engine':browser.version,'width':width,'peerNeverPaused':True,'sameSeat':True,
                'sameFinal':True,'paidExactlyOnceAcrossBothReloads':True,'guestHasNoWallet':True}

with sync_playwright() as pw:
    rows=[]
    for kind,width in [('chromium',390),('webkit',768)]:
        config={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
        with getattr(pw,kind).launch(**config) as browser,app(FIXTURE,'unified') as origin:
            rows.append(check(browser,origin,width))
    print(json.dumps(rows,ensure_ascii=False),flush=True)
