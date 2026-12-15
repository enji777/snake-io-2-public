"""Returning to an already-open directory updates it without waiting for polling."""
import json, os
from playwright.sync_api import expect, sync_playwright
from run import actor, app

def check(browser,origin):
    with actor(browser,origin,1280) as (host,host_ops),actor(browser,origin,390) as (guest,guest_ops):
        password='disposable-door-518'
        host.locator('#room-nickname').fill('ReturnHost')
        host.locator('#room-name').fill('Клуб Возврат')
        host.locator('#room-access').select_option('password')
        host.locator('#room-password').fill(password)
        host.locator('#submit').click()
        expect(host.locator('#status')).to_have_text('В сети')
        room=host.locator('#room-code').inner_text()
        guest.locator('#room-directory summary').press('Enter')
        card=guest.locator(f'[data-room-code="{room}"]')
        expect(card).to_contain_text('Клуб Возврат')
        card.press('Enter')
        expect(guest.locator('#room-password')).to_be_focused()
        guest.locator('#room-password').fill(password)
        guest.locator('#room-password-toggle').press('Enter')
        expect(guest.locator('#room-password')).to_have_attribute('type','text')
        guest.locator('#room-password-back').press('Enter')
        expect(card).to_be_focused()
        expect(guest.locator('#room-password')).to_have_value(password)
        expect(guest.locator('#room-password')).to_have_attribute('type','password')
        assert not guest_ops
        card.press('Enter')
        expect(guest.locator('#room-password')).to_be_focused()
        expect(guest.locator('#room-password')).to_have_value(password)

        guest.locator('#submit').press('Enter')
        expect(guest.locator('#status')).to_have_text('В сети')
        guest.evaluate("r=>{window.qaControlsExpectedClosedStreams=new Set(['/room/'+r+'/stream']);}",room)
        guest.locator('#leave').press('Enter')
        expect(guest.locator('#lobby')).to_be_visible()
        expect(card).to_be_focused(timeout=1800)
        expect(guest.locator('#room-password')).to_have_value('')
        expect(guest.locator('#room-directory')).to_have_attribute('open','')
        assert guest_ops==['room','leave'] and host_ops==['room']
        return dict(engine=browser.version,protectedRoom=True,focusOnOriginalCard=True,passwordMaskedAndPreservedOnBrowse=True,passwordClearedOnExit=True,noAdmissionReplay=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind in os.getenv('QA_ENGINES','chromium,webkit').split(','):
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {'executable_path':os.environ['QA_WEBKIT']}
            with getattr(pw,kind).launch(**opts) as browser,app('room-directory-fixture.mjs') as origin:
                rows.append(check(browser,origin))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
