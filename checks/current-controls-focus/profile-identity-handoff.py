"""When iframe confirms logout, the lobby must not show the old wallet while it verifies the new scope."""
import json,os
from playwright.sync_api import Error,expect,sync_playwright
from run import actor,app

def check(browser,origin,width,manual):
    with actor(browser,origin,width) as (page,events):
        page.locator('#shell-account-button').press('Enter')
        profile=page.frame_locator('#shell-profile-frame')
        profile.locator('#auth [name=username]').fill('IdentityPilot')
        profile.locator('#auth [name=password]').fill('only-synthetic-identity-proof-32')
        profile.locator('#auth [value=register]').click()
        expect(profile.locator('#nick')).to_have_text('IdentityPilot')
        account=page.request.get(origin+'/api/account/me').json()
        public_name='Пилот Льда'
        changed=page.request.post(origin+'/api/account/display-name',
            headers={'Origin':origin,'X-Snake-Account-Id':str(account['id'])},data={'displayName':public_name})
        assert changed.ok
        page.locator('button[data-shell-close="shell-profile"]').click()
        page.evaluate("window.dispatchEvent(new Event('online'))")
        identity=page.locator('#shell-player');wallet=page.locator('#shell-balance')
        nick=page.locator('input[name=nick]')
        expect(identity).to_have_text('IdentityPilot')
        expect(wallet).to_have_text('100 монет')
        expect(nick).to_have_value(public_name)
        if manual:nick.fill('Своя Змея')
        page.locator('#shell-account-button').press('Enter')
        expect(profile.locator('#nick')).to_have_text('IdentityPilot')
        page.wait_for_timeout(175)
        reads=[]
        def hold(route):
            if route.request.frame==page.main_frame:reads.append(route)
            else:route.continue_()
        path=origin+'/api/account/me'
        page.route(path,hold)
        with page.expect_response(lambda r:r.request.method=='POST' and r.url==origin+'/api/account/logout') as logout:
            profile.locator('#logout').click()
        assert logout.value.ok
        expect(profile.locator('#auth')).to_be_visible()
        expect(identity).to_have_text('Проверяю профиль…')
        expect(wallet).to_be_hidden()
        assert wallet.text_content()==''
        expect(nick).to_have_value('Своя Змея' if manual else '')
        assert reads,'identity change did not start a fresh read'
        # Closing the dialog still cannot expose old details.
        page.locator('button[data-shell-close="shell-profile"]').click()
        expect(wallet).to_be_hidden()
        page.unroute(path,hold)
        for pending in reads:
            try:pending.continue_()
            except Error:
                # A superseded focus read may already have been aborted.
                pass
        page.evaluate("window.dispatchEvent(new Event('online'))")
        expect(identity).to_have_text('Гость')
        expect(wallet).to_be_hidden()
        expect(nick).to_have_value('Своя Змея' if manual else '')
        assert not events
        return dict(engine=browser.browser_type.name,width=width,manualNickname=manual,
                    confirmedLogoutHidesOldWalletBeforeProbe=True,guestConfirmedByFreshRead=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        for engine,width,env,manual in [('chromium',320,'CHROMIUM',False),('webkit',390,'QA_WEBKIT',True)]:
            if engine not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            with getattr(pw,engine).launch(executable_path=os.environ[env]) as browser,app() as origin:
                print(json.dumps(check(browser,origin,width,manual)),flush=True)
