"""QA-16/17 keyboard focus across real account form transitions."""
import json
import os
from playwright.sync_api import sync_playwright,expect
from run import actor,app

PASSWORD='local-test-profile-focus-286'

def activate(page, target, suffix, status=200):
    target.focus()
    with page.expect_response(lambda r:r.url.endswith(suffix) and r.request.method=='POST') as reply:
        target.press('Enter')
    assert reply.value.status==status

def check(browser,origin,width):
    with actor(browser,origin,width) as (page,events):
        page.locator('#shell-account-button').press('Enter')
        profile=page.frame_locator('#shell-profile-frame')
        user=profile.locator('#auth [name=username]')
        password=profile.locator('#auth [name=password]')
        heading=profile.locator('#nick')
        user.fill('FocusPilot')
        password.fill(PASSWORD)
        activate(page,profile.locator('#auth [value=register]'),'/api/account/register',201)
        expect(heading).to_have_text('FocusPilot')
        expect(heading).to_be_focused(timeout=600)
        activate(page,profile.locator('#logout'),'/api/account/logout')
        expect(user).to_be_visible()
        expect(user).to_be_focused(timeout=600)
        user.fill('FocusPilot')
        login=profile.locator('#auth [value=login]')
        password.fill('different-fixture-password-48')
        activate(page,login,'/api/account/login',401)
        expect(profile.locator('#status')).not_to_be_empty()
        expect(login).to_be_focused()
        password.fill(PASSWORD)
        activate(page,login,'/api/account/login')
        expect(heading).to_be_focused(timeout=600)
        expect(profile.locator('#balance')).to_have_text('Игровые монеты: 100')
        logout=profile.locator('#logout');logout.focus()
        with page.expect_response(lambda r:r.url.endswith('/api/account/me') and r.status==200):
            logout.evaluate("el=>el.ownerDocument.defaultView.dispatchEvent(new Event('focus'))")
        expect(logout).to_be_focused()
        assert events==[]
        return {'engine':browser.version,'width':width,'registerFocus':True,'logoutFocus':True,
                'loginFocus':True,'stableFocusOnRefreshAndReject':True,'sameWallet':True}

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,width in [('chromium',320),('webkit',390)]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app() as origin:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
