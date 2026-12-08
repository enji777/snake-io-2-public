"""Actual loopback rejection and user-driven reload; no request is replayed."""
import json
import os
from playwright.sync_api import expect, sync_playwright
from run import actor, app, join

def check(browser,origin,width):
    with actor(browser,origin,width) as (page,events):
        edits=[]
        navigations=[]
        page.on('framenavigated',lambda frame:navigations.append(1) if frame==page.main_frame else None)
        def unsupported(route):
            if route.request.method!='POST':return route.fallback()
            edits.append(1)
            route.continue_(headers={**route.request.headers,'x-snake-protocol':'999'})
        path=origin+'/room'
        page.route(path,unsupported)
        page.locator('[name=nick]').fill('UnsupportedFixture')
        with page.expect_response(lambda r:r.url==path and r.status==409) as refusal:
            page.locator('#submit').click()
        assert refusal.value.json()=={'error':'client_upgrade_required'}
        assert 'set-cookie' not in refusal.value.headers
        expect(page.locator('#lobby-status')).to_contain_text('версия игры устарела')
        refresh=page.get_by_role('button',name='Обновить страницу')
        expect(refresh).to_be_visible(timeout=700)
        assert page.evaluate("sessionStorage.getItem('snake.resume.v1')")==None
        assert navigations==[] and events==['room'] and edits==[1]
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        page.unroute(path,unsupported)
        with page.expect_navigation(wait_until='domcontentloaded'):
            refresh.focus()
            page.keyboard.press('Enter')
        expect(page.locator('#lobby')).to_be_visible()
        expect(refresh).to_be_hidden()
        assert len(navigations)==1 and events==['room']
        join(page,'UpdatedFixture')
        assert events==['room','room']
        return {'engine':browser.version,'width':width,'realProtocol409':True,'userReloadsOnce':True,
                'noAutoRetry':True,'acceptedOnlyAfterNewClick':True}

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,width in [('chromium',320),('webkit',768)]:
            config={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**config) as browser,app() as origin:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
