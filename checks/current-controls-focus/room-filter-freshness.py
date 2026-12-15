"""Loopback: an old room must not count as a verified open-room match."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app

def check(browser,origin,width):
    with actor(browser,origin,1280) as (host,_),actor(browser,origin,width,True) as (guest,orders):
        host.locator('#room-nickname').fill('CurrentRoomFilterQA')
        host.locator('#room-access').select_option('open')
        host.locator('#submit').click()
        expect(host.locator('#status')).to_have_text('В сети')
        room=host.locator('#room-code').inner_text()
        guest.bring_to_front()
        guest.locator('#room-directory summary').tap()
        card=guest.locator(f'[data-room-code="{room}"]')
        expect(card).to_be_visible()
        guest.locator('#room-filter-summary').tap()
        access=guest.locator('#room-filter-access')
        access.select_option('open')
        status=guest.locator('#room-filter-status')
        expect(status).to_contain_text('По фильтру: 1 из 1')
        card.focus()
        guest.context.set_offline(True)
        expect(card).to_be_hidden()
        expect(status).to_have_text('Совпадения пока не подтверждены. Фильтры сохранены.')
        expect(guest.locator('#room-filter-query')).to_be_focused()
        guest.keyboard.press('Enter')
        assert orders==[]
        with guest.expect_response(lambda r:r.url==origin+'/rooms' and r.status==200,timeout=5000):
            guest.context.set_offline(False)
        expect(status).to_contain_text('По фильтру: 1 из 1')
        expect(access).to_have_value('open')
        expect(guest.locator('#room-filter-query')).to_be_focused()
        expect(card).not_to_have_attribute('aria-disabled','true')
        card.tap()
        expect(guest.locator('#status')).to_have_text('В сети')
        assert orders==['room']
        return dict(engine=browser.browser_type.name,width=width,
                    staleOpenCountRemoved=True,filterAndFocusKept=True,explicitJoinOnly=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        for engine,width,env in [('chromium',320,'CHROMIUM'),('webkit',390,'WEBKIT')]:
            if engine not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            with getattr(pw,engine).launch(executable_path=os.environ[env]) as browser,app('room-directory-fixture.mjs') as origin:
                print(json.dumps(check(browser,origin,width)),flush=True)
