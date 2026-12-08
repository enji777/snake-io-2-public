"""QA-24: version refusal in a waiting room; explicit reload keeps the seat."""
import json
import os
from playwright.sync_api import expect, sync_playwright
from run import actor, app, join

def check(browser,origin,width):
    with actor(browser,origin,width) as (page,events):
        room=join(page,'RoomRefreshFixture')
        before=page.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1'))")
        assert before['room']==room
        navigations=[]
        page.on('framenavigated',lambda frame:navigations.append(1) if frame==page.main_frame else None)
        path=origin+'/room/'+room+'/start-round'
        def unsupported(route):
            route.continue_(headers={**route.request.headers,'x-snake-protocol':'999'})
        page.route(path,unsupported)
        with page.expect_response(lambda r:r.url==path and r.status==409) as refusal:
            page.locator('#round-start').click()
        assert refusal.value.json()=={'error':'client_upgrade_required'}
        expect(page.locator('#status')).to_contain_text('версия игры устарела')
        refresh=page.get_by_role('button',name='Обновить страницу')
        expect(refresh).to_be_visible(timeout=700)
        assert events==['room','start-round'] and navigations==[]
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        page.unroute(path,unsupported)
        with page.expect_navigation(wait_until='domcontentloaded'):
            refresh.focus()
            page.keyboard.press('Enter')
        expect(page.locator('#status')).to_have_text('В сети',timeout=6500)
        expect(page.locator('#room-code')).to_have_text(room)
        assert page.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1'))")==before
        expect(refresh).to_be_hidden()
        assert events==['room','start-round','resume'] and len(navigations)==1
        page.locator('#round-start').click()
        page.wait_for_function('()=>qaControls.frame?.phase==="active"')
        assert events==['room','start-round','resume','start-round']
        return {'engine':browser.version,'width':width,'literalServer409':True,'sameSeatAfterRefresh':True,'noAutomaticStart':True}

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,width in [('chromium',320),('webkit',768)]:
            config={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**config) as browser,app() as origin:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
