"""Loopback: incomplete outer profile replies must not erase the last good identity."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app

def check(browser,origin,baseline):
    with actor(browser,origin,390) as (page,events):
        page.locator('#shell-account-button').press('Enter')
        profile=page.frame_locator('#shell-profile-frame')
        profile.locator('#auth [name=username]').fill('SummaryPilot')
        profile.locator('#auth [name=password]').fill('only-synthetic-summary-proof-32')
        profile.locator('#auth [value=register]').click()
        expect(profile.locator('#nick')).to_have_text('SummaryPilot')
        page.locator('button[data-shell-close="shell-profile"]').click()
        identity=page.locator('#shell-player')
        balance=page.locator('#shell-balance')
        badge=page.locator('#shell-account-status')
        expect(identity).to_have_text('SummaryPilot')
        expect(balance).to_have_text('100 монет')
        page.locator('input[name=nick]').fill('Пилот Ночи')
        path=origin+'/api/account/me'
        page.route(path,lambda route:route.fulfill(status=200,json={}))
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        if baseline:
            expect(identity).to_have_text('Гость')
            expect(balance).to_have_text('undefined монет')
            return {'partialReplyErasedIdentity':True,'walletRenderedUndefined':True}
        expect(badge).to_contain_text('временно недоступен')
        expect(identity).to_have_text('SummaryPilot')
        expect(balance).to_have_text('100 монет')
        expect(page.locator('input[name=nick]')).to_have_value('Пилот Ночи')
        page.unroute(path)
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        expect(badge).to_be_empty()
        expect(balance).to_have_text('100 монет')
        assert events==[]
        return {'sameSignedIdentity':True,'lastWalletPreserved':True,'warningClearedWhenRecovered':True}

if __name__=='__main__':
    with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app() as origin:
        print(json.dumps(check(browser,origin,os.getenv('QA_BASELINE')=='1')),flush=True)
