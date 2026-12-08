"""QA-16/17 in real browsers with simulated short viewport, not a physical IME."""
import json
import os
from playwright.sync_api import sync_playwright,expect
from run import actor,app

def inside(el):
    return el.evaluate('''e => {
       const r=e.getBoundingClientRect(),v=e.ownerDocument.defaultView.visualViewport;
       return r.top >= v.offsetTop-1 && r.bottom <= v.offsetTop+v.height+1 &&
              r.left >= v.offsetLeft-1 && r.right <= v.offsetLeft+v.width+1;
    }''')

def check(browser,origin,touch):
    with actor(browser,origin,320,touch=touch) as (page,events):
        press=lambda e: e.tap() if touch else e.click()
        page.set_viewport_size({'width':320,'height':568})
        open_button=page.locator('#shell-account-button')
        press(open_button)
        dialog=page.locator('#shell-profile')
        frame=page.frame_locator('#shell-profile-frame')
        user=frame.locator('#auth [name=username]');passwd=frame.locator('#auth [name=password]')
        user.fill('ShortProfilePilot')
        passwd.fill('local-profile-short-pass-947')
        # The game viewport becoming short is simulated by the browser;
        # no operating system virtual keyboard participates in this test.
        page.set_viewport_size({'width':320,'height':244})
        expect(dialog).to_be_in_viewport(ratio=.98)
        close=page.get_by_role('button',name='Закрыть профиль')
        assert inside(close)
        assert page.evaluate('document.documentElement.scrollWidth===innerWidth')
        assert frame.locator('html').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
        register=frame.locator('#auth [value=register]')
        register.scroll_into_view_if_needed()
        assert inside(register)
        with page.expect_response(lambda r:r.url.endswith('/api/account/register') and r.request.method=='POST') as registered:
            press(register)
        assert registered.value.status==201
        expect(frame.locator('#balance')).to_have_text('Игровые монеты: 100')
        mint=frame.locator('button[data-item-id=mint]')
        press(mint)
        confirm=frame.get_by_role('dialog',name='Подтвердить покупку?')
        expect(confirm).to_be_visible()
        assert inside(confirm),confirm.bounding_box()
        cancel=frame.locator('#shop-cancel')
        cancel.scroll_into_view_if_needed()
        assert inside(cancel),cancel.bounding_box()
        press(cancel)
        expect(confirm).to_be_hidden()
        expect(frame.locator('#balance')).to_have_text('Игровые монеты: 100')
        page.set_viewport_size({'width':568,'height':320})
        expect(dialog).to_be_in_viewport(ratio=.98)
        assert inside(close)
        press(close)
        expect(dialog).to_be_hidden()
        expect(open_button).to_be_focused()
        assert events==[]
        return {'engine':browser.version,'viewports':[[320,568],[320,244],[568,320]],
                'touchEmulated':touch,'registered':True,'purchaseCancelNoDebit':True,'profileFocusReturned':True}

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind in os.getenv('QA_ENGINES','chromium,webkit').split(','):
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app() as origin:
                rows.append(check(browser,origin,kind=='chromium'))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
