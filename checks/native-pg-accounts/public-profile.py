"""Owned native HTTPS/PG: starter economy and visible game-vs-test help."""
import json
import os
from playwright.sync_api import sync_playwright,expect
from run import local_fixture,api,profile,player,sign_in

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),headless=True,
                               args=['--disable-dev-shm-usage','--no-proxy-server'])
    with local_fixture('public-profile') as (cfg,audit):
        for width,name in [(390,'PublicZeroPhoneQA'),(1280,'PublicZeroDesktopQA')]:
            page=player(browser,cfg,width)
            profile(page,cfg)
            sign_in(page,name,'disposable-native-public-profile-68',register=True)
            expect(page.locator('#balance')).to_have_text('Игровые монеты: 0')
            me=api(page,'/api/account/me')['body']
            assert me['balance']==0 and me['equipped'] is None and me['inventory']==[]
            assert me['earningRules']=={'mode':'timed','maxPerMatch':10,'maxPerUtcDay':50}
            expect(page.locator('#profile-earning-public')).to_be_visible()
            expect(page.locator('#profile-earning-public')).to_contain_text('до 50 в день по UTC')
            expect(page.locator('#profile-earning-demo')).to_be_hidden()
            expect(page.locator('#profile-reward-note')).to_contain_text('свободная арена без наград')
            refused=api(page,'/api/account/buy',{'itemId':'mint','expectedPrice':60,
                         'expectedAccount':me['id'],'requestId':'public-profile-browser-probe'})
            assert refused['code']==409 and refused['body']['error']=='insufficient_coins'
            page.reload(wait_until='domcontentloaded')
            expect(page.locator('#nick')).to_have_text(name)
            expect(page.locator('#balance')).to_have_text('Игровые монеты: 0')
            expect(page.locator('#profile-earning-public')).to_contain_text('до 50 в день по UTC')
            page.locator('#logout').click()
            expect(page.locator('#auth')).to_be_visible()
            expect(page.locator('#profile-earning-public')).to_have_text('')
            expect(page.locator('#shop-earning-guide')).to_have_text('')
            page.context.close()
    assert audit=={'balances':[0,0],'starter':[0,0],'skins':0},audit
    with local_fixture('disabled') as (cfg,demo_audit):
        page=player(browser,cfg,390)
        profile(page,cfg)
        sign_in(page,'DemoCoinsPhoneQA','disposable-native-demo-profile-986',register=True)
        expect(page.locator('#balance')).to_have_text('Игровые монеты: 100')
        expect(page.locator('#profile-earning-demo')).to_contain_text('тестовых монет')
        expect(page.locator('#profile-earning-public')).to_be_hidden()
        expect(page.locator('#shop-earning-guide')).to_be_hidden()
        assert 'earningRules' not in api(page,'/api/account/me')['body']
        page.context.close()
    assert demo_audit=={}
    print(json.dumps({'chromium':browser.version,'viewports':[390,1280],'newWallets':[0,0],
                      'emptyPaidInventory':True,'retainedAfterReload':True,
                      'releaseShowsUtcCap':True,'demoKeepsTestCopy':True,'logoutClearedRules':True}))
    browser.close()
