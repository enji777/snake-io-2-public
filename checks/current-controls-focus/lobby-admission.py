"""Actual Chromium lobby requests; timing controlled at owned loopback only."""
import json
import os
from time import monotonic

from playwright.sync_api import Error, expect, sync_playwright
from run import actor, app


def mobile(browser, origin):
    with actor(browser, origin, 390, touch=True) as (p, events):
        status, quick, solo = [p.locator('#'+n) for n in ('lobby-status', 'quick', 'solo')]
        expect(status).to_have_attribute('role', 'status')
        held = []
        p.route(origin+'/room', lambda route: held.append(route))
        start = monotonic()
        with p.expect_request(lambda r:r.url == origin+'/room' and r.method == 'POST'):
            quick.tap()
        assert len(held) == 1
        expect(quick).to_be_disabled()
        expect(solo).to_be_disabled()
        expect(status).to_contain_text('дольше обычного',timeout=6500)
        assert monotonic()-start >= 3
        expect(p.locator('#game')).to_be_hidden()
        assert events == ['room']
        expect(status).to_contain_text('Вход не подтверждён',timeout=13000)
        assert monotonic()-start >= 12
        expect(quick).to_be_enabled()
        expect(solo).to_be_enabled()
        expect(p.locator('#game')).to_be_hidden()
        assert p.evaluate("sessionStorage.getItem('snake.resume.v1')")==None
        assert events == ['room']
        try:
            held[0].abort()
        except Error:
            pass  # The browser may already have removed the intercepted request.
        p.unroute(origin+'/room')
        # A fresh user decision uses the ordinary route. No background replay.
        solo.tap()
        expect(p.locator('#status')).to_have_text('В сети',timeout=6500)
        assert events[:2] == ['room','room']
        assert p.evaluate("Boolean(sessionStorage.getItem('snake.resume.v1'))")


def desktop(browser, origin):
    with actor(browser, origin, 1280) as (p, events):
        status=p.locator('#lobby-status')
        p.locator('#friend-code').fill('ZZZZZZ')
        with p.expect_response(lambda r:r.url == origin+'/room' and r.status == 404):
            p.locator('#submit').click()
        expect(status).to_have_text('Комната не найдена или уже закрылась.')
        p.locator('#friend-code').fill('')
        p.route(origin+'/room',lambda route:route.fulfill(status=201,json={}))
        p.locator('#quick').click()
        expect(status).to_contain_text('Вход не подтверждён')
        expect(p.locator('#game')).to_be_hidden()
        assert p.evaluate("sessionStorage.getItem('snake.resume.v1')")==None
        p.unroute(origin+'/room')
        held=[]
        p.route(origin+'/room',lambda route:held.append(route))
        with p.expect_request(lambda r:r.url == origin+'/room' and r.method == 'POST'):
            p.locator('#quick').click()
        expect(status).to_contain_text('дольше обычного',timeout=6500)
        assert len(held)==1 and events == ['room']*3
        with p.expect_response(lambda r:r.url == origin+'/room' and r.status == 201):
            held[0].continue_()
        expect(p.locator('#status')).to_have_text('В сети',timeout=6500)
        expect(p.locator('#quick-tag')).to_be_visible()
        assert events == ['room']*3


with sync_playwright() as pw:
    with app() as origin:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),
            headless=True,args=['--disable-dev-shm-usage','--no-proxy-server'])
        mobile(browser, origin)
        desktop(browser, origin)
        print(json.dumps({'chromium':browser.version,'viewports':[390,1280],
          'slowNoticeSeconds':3,'boundedWaitSeconds':12,'retransmissions':0,
          'explicitRejection':True,'malformedSuccessRejected':True,'slowSuccessAccepted':True,
          'manualTrainingAfterTimeout':True}))
        browser.close()
