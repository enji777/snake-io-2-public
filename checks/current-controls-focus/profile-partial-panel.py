"""Loopback: incomplete background profile read must leave the visible shop intact."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app

def check(browser,origin,baseline):
    with actor(browser,origin,320) as (page,events):
        page.locator('#shell-account-button').press('Enter')
        profile=page.frame_locator('#shell-profile-frame')
        profile.locator('#auth [name=username]').fill('PanelReadPilot')
        profile.locator('#auth [name=password]').fill('only-synthetic-panel-read-32')
        profile.locator('#auth [value=register]').click()
        name=profile.locator('#nick');balance=profile.locator('#balance')
        mint=profile.locator('#items button[data-item-id=mint]')
        expect(name).to_have_text('PanelReadPilot')
        expect(balance).to_have_text('Игровые монеты: 100')
        mint.focus()
        path=origin+'/api/account/me'
        page.route(path,lambda route:route.fulfill(status=200,json={'id':1,'name':'Incomplete','balance':0}))
        def refresh():
            mint.evaluate("el=>el.ownerDocument.defaultView.dispatchEvent(new Event('focus'))")
        refresh()
        if baseline:
            expect(name).to_have_text('Incomplete')
            expect(balance).to_have_text('Игровые монеты: 0')
            expect(mint).to_have_count(0)
            return {'partialReplyReplacedProfile':True,'shopCleared':True}
        status=profile.locator('#profile-read-status')
        expect(status).to_contain_text('Не удалось обновить профиль')
        expect(name).to_have_text('PanelReadPilot')
        expect(balance).to_have_text('Игровые монеты: 100')
        expect(mint).to_be_focused()
        page.unroute(path)
        refresh()
        expect(status).to_be_empty()
        expect(mint).to_be_focused()
        assert events==[]
        return {'walletAndShopPreserved':True,'focusPreserved':True,'nextValidReadClearsNotice':True}

if __name__=='__main__':
    with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app() as origin:
        print(json.dumps(check(browser,origin,os.getenv('QA_BASELINE')=='1')),flush=True)
