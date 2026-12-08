"""One refresh is queued when the player asks during an older directory read."""
import json, os
from playwright.sync_api import expect, sync_playwright
from run import actor, app

def check(browser,origin,width):
    with actor(browser,origin,1280) as (host,_),actor(browser,origin,width) as (guest,guest_ops):
        path=origin+'/rooms'
        held=[]
        empty=guest.request.get(path)
        assert empty.status==200 and empty.json()=={'rooms':[]}
        def intercept(route):
            if held:
                route.continue_()
                return
            held.append(route)
        guest.route(path,intercept)
        with guest.expect_request(path):guest.locator('#room-directory summary').press('Enter')
        expect(guest.locator('#room-directory-status')).to_have_text('Обновляю список…')
        assert len(held)==1
        listing=guest.locator('#room-directory-rows')
        if os.getenv('QA_BASELINE')!='1':expect(listing).to_have_attribute('aria-busy','true')
        host.locator('#room-nickname').fill('NewListedHost')
        host.locator('#room-access').select_option('open')
        host.locator('#submit').click()
        expect(host.locator('#status')).to_have_text('В сети')
        room=host.locator('#room-code').inner_text()
        refresh=guest.locator('#refresh-room-directory')
        refresh.focus()
        reads=[]
        guest.on('request',lambda r: reads.append(1) if r.url==path else None)
        guest.keyboard.press('Enter')
        guest.keyboard.press('Enter')
        guest.keyboard.press('Enter')
        assert reads==[]
        held[0].fulfill(response=empty)
        card=guest.locator(f'[data-room-code="{room}"]')
        expect(card).to_contain_text('NewListedHost',timeout=2000)
        expect(refresh).to_be_focused()
        status=guest.locator('#room-directory-status')
        if os.getenv('QA_BASELINE')=='1':expect(status).to_be_empty()
        else:expect(status).to_have_text('Комнат в списке: 1')
        assert listing.get_attribute('aria-busy') is None
        assert reads==[1] and guest_ops==[]
        with guest.expect_response(path):
            guest.evaluate('document.dispatchEvent(new Event("visibilitychange"))')
        expect(status).to_be_empty()
        expect(refresh).to_be_focused()
        assert reads==[1,1] and guest_ops==[]
        return dict(engine=browser.version,width=width,realOldEmptyResponse=True,oneFreshRead=True,
                    latestRoomVisible=True,focusKept=True,noAdmission=True,
                    manualCount=os.getenv('QA_BASELINE')!='1',automaticReadSilent=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,width in [('chromium',320),('webkit',390)]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app('room-directory-fixture.mjs') as origin:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
