"""A keyboard player keeps board focus after spending the last point on boost."""
import os
from playwright.sync_api import expect, sync_playwright
from run import accepted, actor, app, join, press_record

with sync_playwright() as pw:
    for kind,key,width in [('chromium','CHROMIUM',960),('webkit','QA_WEBKIT',390)]:
        with app('boost-exhausted-fixture.mjs') as origin, getattr(pw,kind).launch(executable_path=os.environ[key]) as browser, actor(browser,origin,width) as (page,orders):
            join(page,'BoostFocus',mode='sandbox')
            boost=page.locator('#boost')
            board=page.locator('#board')
            expect(boost).to_be_enabled()
            boost.focus()
            expect(boost).to_be_focused()
            expect(page.locator('#score')).to_have_text('1')
            def boost_request(response):
                return response.status==200 and bool((cmd:=press_record(response.request)) and cmd['boost'] is True)
            with page.expect_response(boost_request,timeout=3800) as response:
                page.keyboard.down('Enter')
            hit=press_record(response.value.request)
            expect(page.locator('#score')).to_have_text('0')
            expect(boost).to_have_text('Нужна масса')
            expect(page.locator('#boost-effect-note')).to_have_text('Собери еду, чтобы снова использовать рывок.')
            expect(boost).to_have_attribute('aria-pressed','false')
            assert page.evaluate('document.activeElement?.id')=='board','exhausted boost left keyboard focus outside the board'
            page.keyboard.up('Enter')
            accepted(page,lambda:page.keyboard.press('ArrowUp'),False,
                     lambda c:c['seq']>hit['seq'] and c['angle']<-1)
            assert orders==['room']
            print(kind,width,'server accepted boost and turn; focus returned to board at zero mass',flush=True)
