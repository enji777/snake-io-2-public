"""Loopback: mask a visible room password on link loss, preserving its draft."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app

def check(browser,origin,width):
    with actor(browser,origin,1280) as (host,_),actor(browser,origin,width,True) as (guest,orders):
        secret='local-door-check-94'
        host.locator('#room-nickname').fill('ProtectedRoomQA')
        host.locator('#room-access').select_option('password')
        host.locator('#room-password').fill(secret)
        host.locator('#submit').click()
        expect(host.locator('#status')).to_have_text('В сети')
        room=host.locator('#room-code').inner_text()
        guest.bring_to_front();guest.locator('#room-directory summary').tap()
        card=guest.locator(f'[data-room-code="{room}"]')
        expect(card).to_be_visible()
        guest.locator('#room-filter-summary').tap()
        access=guest.locator('#room-filter-access')
        access.select_option('locked')
        card.tap()
        pwd=guest.locator('#room-password')
        expect(pwd).to_be_focused()
        pwd.fill(secret)
        guest.locator('#room-password-toggle').tap()
        expect(pwd).to_have_attribute('type','text')
        pwd.focus();pwd.evaluate('e=>e.setSelectionRange(2,7)')
        guest.context.set_offline(True)
        expect(pwd).to_have_attribute('type','password')
        assert pwd.input_value()==secret and orders==[]
        expect(pwd).to_be_focused()
        assert pwd.evaluate('e=>[e.selectionStart,e.selectionEnd]')==[2,7]
        expect(guest.locator('#submit')).to_be_disabled()
        with guest.expect_response(lambda r:r.url==origin+'/rooms' and r.status==200,timeout=5000):
            guest.context.set_offline(False)
        expect(pwd).to_have_attribute('type','password')
        assert pwd.input_value()==secret and orders==[]
        expect(access).to_have_value('locked')
        guest.locator('#submit').tap()
        expect(guest.locator('#status')).to_have_text('В сети')
        assert orders==['room'] and guest.locator('#room-code').inner_text()==room
        return dict(engine=browser.browser_type.name,width=width,draftMaskedOnLoss=True,caretKept=True,
                    lockedFilterKept=True,explicitPasswordOnlyJoin=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        for engine,width,env in [('chromium',320,'CHROMIUM'),('webkit',390,'WEBKIT')]:
            if engine not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            with getattr(pw,engine).launch(executable_path=os.environ[env]) as browser,app('room-directory-fixture.mjs') as origin:
                print(json.dumps(check(browser,origin,width)),flush=True)
