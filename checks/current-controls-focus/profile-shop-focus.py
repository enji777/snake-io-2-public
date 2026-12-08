"""QA-16/17: real keyboard confirmation, equip, refresh and reset."""
import json
import os
from playwright.sync_api import sync_playwright,expect
from run import actor,app

def enter(page, button, endpoint, expected=200):
    button.focus()
    with page.expect_response(lambda r:r.url.endswith(endpoint) and r.request.method=='POST') as reply:
        button.press('Enter')
    assert reply.value.status==expected

def check(browser,origin,width):
    with actor(browser,origin,width) as (page,events):
        calls=[]
        page.on('request',lambda r:calls.append(r.url.rsplit('/',1)[1]) if
                r.method=='POST' and r.url.startswith(origin+'/api/account/') else None)
        page.locator('#shell-account-button').press('Enter')
        frame=page.frame_locator('#shell-profile-frame')
        frame.locator('#auth [name=username]').fill('ShopFocusPilot')
        frame.locator('#auth [name=password]').fill('local-only-shop-key-pass-269')
        enter(page,frame.locator('#auth [value=register]'),'/api/account/register',201)
        mint=frame.locator('button[data-item-id=mint]')
        row=mint.locator('..')
        mint.press('Enter')
        expect(frame.locator('#shop-cancel')).to_be_focused()
        enter(page,frame.locator('#shop-accept'),'/api/account/buy')
        expect(mint).to_have_text('Выбрать')
        expect(mint).to_be_focused()
        enter(page,mint,'/api/account/equip')
        expect(mint).to_have_text('Выбран')
        expect(mint).to_be_disabled()
        expect(row).to_be_focused(timeout=650)
        with page.expect_response(lambda r:r.url.endswith('/api/account/me') and r.status==200):
            row.evaluate("el=>el.ownerDocument.defaultView.dispatchEvent(new Event('focus'))")
        expect(row).to_be_focused()
        page.keyboard.press('Tab')
        expect(frame.locator('#logout')).to_be_focused()
        reset=frame.locator('#reset')
        enter(page,reset,'/api/account/equip')
        label=frame.locator('#equipped')
        expect(label).to_contain_text('Обычный')
        expect(reset).to_be_disabled()
        expect(label).to_be_focused()
        expect(mint).to_have_text('Выбрать')
        expect(frame.locator('#balance')).to_have_text('Игровые монеты: 40')
        assert events==[]
        assert calls==['register','buy','equip','equip'],calls
        return {'engine':browser.version,'width':width,'singlePurchase':True,'focusAfterEquipAndReset':True,
                'sameFocusAfterRefresh':True,'balance':40}

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,width in [('chromium',320),('webkit',390)]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app() as origin:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
