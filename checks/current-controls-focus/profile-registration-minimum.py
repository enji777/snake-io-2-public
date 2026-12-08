"""Actual account-panel regression: five characters rejected, six register and sign in."""
import json
import os

from playwright.sync_api import expect, sync_playwright
from run import actor, app

PASSWORD = 'Sn4ke!'


def check(browser, origin, width):
    with actor(browser, origin, width) as (page, events):
        page.locator('#shell-account-button').press('Enter')
        profile = page.frame_locator('#shell-profile-frame')
        user = profile.locator('#auth [name=username]')
        password = profile.locator('#auth [name=password]')
        register = profile.locator('#auth [value=register]')
        login = profile.locator('#auth [value=login]')
        heading = profile.locator('#nick')

        expect(password).to_have_attribute('minlength', '6')
        expect(password).to_have_accessible_name('Пароль (от 6 символов)')
        expect(profile.locator('#recovery-issue [name=currentPassword]')).to_have_attribute('minlength', '6')
        expect(profile.locator('#recovery-reset [name=newPassword]')).to_have_attribute('minlength', '12')
        user.fill('SixPasswordBrowser')
        password.press_sequentially(PASSWORD[:-1])
        register.click()
        expect(heading).to_be_hidden()
        assert password.evaluate('el => el.validity.tooShort')
        password.press(PASSWORD[-1])
        assert password.evaluate('el => el.validity.valid')
        with page.expect_response(lambda r:r.url.endswith('/api/account/register') and r.request.method=='POST') as registration:
            register.click()
        assert registration.value.status == 201
        expect(heading).to_have_text('SixPasswordBrowser')
        expect(profile.locator('#balance')).to_have_text('Игровые монеты: 100')

        profile.locator('#logout').click()
        expect(password).to_be_visible()
        user.fill('SixPasswordBrowser')
        password.fill(PASSWORD)
        with page.expect_response(lambda r:r.url.endswith('/api/account/login') and r.request.method=='POST') as sign_in:
            login.click()
        assert sign_in.value.status == 200
        expect(heading).to_have_text('SixPasswordBrowser')
        expect(profile.locator('#balance')).to_have_text('Игровые монеты: 100')
        assert events == []
        return {'engine':browser.version,'width':width,'fiveRejectedByForm':True,'sixAccepted':True,
                'sameAccountAfterLogin':True,'recoveryNewPasswordMinUnchanged':True}


if __name__ == '__main__':
    with sync_playwright() as pw:
        rows = []
        for kind, width in [('chromium',320),('webkit',390)]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):
                continue
            opts = {'executable_path':os.environ['CHROMIUM']} if kind == 'chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser, app() as origin:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
