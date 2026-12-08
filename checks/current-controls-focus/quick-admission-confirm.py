"""Real browser confirmation after a loopback Quick admission reply is lost."""
import json
import os

from playwright.sync_api import expect, sync_playwright
from run import actor, app


with app() as origin,sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),headless=True,
                               args=['--no-proxy-server','--disable-dev-shm-usage'])
    upstream=pw.request.new_context()
    try:
        with actor(browser,origin,390,touch=True) as (mobile, events), actor(browser,origin,1280) as (peer, _):
            committed=[]
            def lose_reply(route):
                # Forward to the actual fixture via an isolated HTTP context
                # so the browser receives neither the response nor its cookie.
                request=route.request
                proof=request.header_value('X-Snake-Quick-Attempt')
                assert len(proof)==43
                response=upstream.post(origin+'/room',headers={'Origin':origin,
                  'Content-Type':'application/json','X-Snake-Protocol':'1','X-Snake-Quick-Attempt':proof},
                  data=request.post_data_json,max_redirects=0)
                assert response.status==201
                committed.append({k:response.json()[k] for k in ('room','id')})
                route.abort()
            mobile.route(origin+'/room',lose_reply)
            mobile.locator('#quick').tap()
            check=mobile.get_by_role('button',name='Проверить прошлый поиск · Ночной биом')
            expect(check).to_be_visible(timeout=5000)
            assert len(committed)==1 and events==['room']
            assert mobile.evaluate("sessionStorage.getItem('snake.resume.v1')")==None
            assert not any(c['name'].startswith('snake_resume_') for c in mobile.context.cookies())
            mobile.unroute(origin+'/room')
            with mobile.expect_response(lambda r:r.url==origin+'/quick-admission') as confirmed:
                check.tap()
            assert confirmed.value.status==200
            expect(mobile.locator('#status')).to_have_text('В сети')
            assert mobile.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1'))")==committed[0]
            assert events.count('room')==1
            expect(mobile.locator('#quick-wait')).to_be_visible()
            peer.locator('#quick').click()
            expect(peer.locator('#status')).to_have_text('В сети')
            assert peer.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1')).room")==committed[0]['room']
            for page in (mobile,peer):
                expect(page.locator('#round-results li')).to_have_count(2,timeout=24000)
            finals=lambda p:[r.replace(' (ты)','') for r in p.locator('#round-results li').all_text_contents()]
            assert finals(mobile)==finals(peer)
        with actor(browser,origin,1280) as (desktop, events):
            desktop.route(origin+'/room',lambda route:route.abort())
            desktop.locator('#quick').press('Enter')
            check=desktop.get_by_role('button',name='Проверить прошлый поиск · Ночной биом')
            expect(check).to_be_visible()
            expect(check).to_be_focused()
            with desktop.expect_response(lambda r:r.url==origin+'/quick-admission') as absent:
                check.click()
            assert absent.value.status==404
            expect(desktop.locator('#lobby-status')).to_have_text('Прошлый поиск не подтверждён. Новый поиск не начат.')
            expect(desktop.locator('#game')).to_be_hidden()
            assert events==['room']
        print(json.dumps({'chromium':browser.version,'viewports':[390,1280],'realCommittedSeatRecovered':True,
          'singleAdmissionPerClient':True,'sameQuickFinal':True,'unknownCheckDoesNotQueue':True}))
    finally:
        upstream.dispose()
        browser.close()
