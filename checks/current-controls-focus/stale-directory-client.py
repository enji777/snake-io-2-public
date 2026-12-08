"""List admission refused by server version check; explicit nearby reload only."""
import json, os
from playwright.sync_api import expect, sync_playwright
from run import actor, app

def check(browser,origin,width):
    with actor(browser,origin,1280) as (host,_),actor(browser,origin,width) as (guest,guest_ops):
        host.locator('#room-nickname').fill('CurrentHost')
        host.locator('#room-access').select_option('open')
        host.locator('#submit').click()
        expect(host.locator('#status')).to_have_text('В сети')
        room=host.locator('#room-code').inner_text()
        guest.locator('#room-directory summary').press('Enter')
        card=guest.locator(f'[data-room-code="{room}"]')
        expect(card).to_contain_text('CurrentHost')
        path=origin+'/room'
        def unsupported(route):
            route.continue_(headers={**route.request.headers,'x-snake-protocol':'999'})
        guest.route(path,unsupported)
        nav=[]
        guest.on('framenavigated',lambda frame:nav.append(1) if frame==guest.main_frame else None)
        with guest.expect_response(lambda r:r.url==path and r.status==409) as refusal:
            card.press('Enter')
        assert refusal.value.json()=={'error':'client_upgrade_required'}
        expect(guest.locator('#room-directory-admission')).to_contain_text('версия игры устарела')
        refresh=guest.locator('#room-directory-refresh-client')
        expect(refresh).to_be_focused(timeout=1700)
        expect(refresh).to_be_in_viewport()
        expect(guest.locator('#lobby-refresh-client')).to_be_hidden()
        assert nav==[] and guest_ops==['room']
        guest.unroute(path,unsupported)
        with guest.expect_navigation(wait_until='domcontentloaded'):
            guest.keyboard.press('Enter')
        expect(refresh).to_be_hidden()
        assert nav==[1] and guest_ops==['room']
        guest.locator('#room-directory summary').press('Enter')
        card.press('Enter')
        expect(guest.locator('#status')).to_have_text('В сети')
        expect(host.locator('#waiting-roster-list li')).to_have_count(2)
        assert guest_ops==['room','room']
        return dict(engine=browser.version,width=width,real409=True,visibleFocusedAction=True,explicitReload=True,noAdmissionReplay=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,width in [('chromium',320),('webkit',390)]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app('room-directory-fixture.mjs') as origin:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
