"""A tall public-beta phone keeps the reset disclosure and non-jumping arena."""
import os
from playwright.sync_api import expect, sync_playwright
from run import actor, app, join

with sync_playwright() as pw:
    for kind,key in [('chromium','CHROMIUM'),('webkit','QA_WEBKIT')]:
        with app('public-short-lobby-fixture.mjs') as origin, getattr(pw,kind).launch(executable_path=os.environ[key]) as browser, actor(browser,origin,390,True) as (page,orders):
            note=page.locator('#temporary-accounts')
            compact=note.locator('.temporary-accounts-match')
            full=note.locator('.temporary-accounts-full')
            expect(note).to_be_visible()
            expect(full).to_contain_text('Не используй свой обычный пароль.')
            expect(compact).to_be_hidden()
            code=join(page,'Телефон',touch=True)
            expect(compact).to_be_visible()
            expect(full).to_be_hidden()
            expect(compact).to_contain_text('сброс онлайн-прогресса при перезапуске')
            box=note.bounding_box();board=page.locator('#board').bounding_box()
            assert box and box['height']<=25,box
            page.locator('#round-start').tap()
            page.wait_for_function("()=>qaControls.frame?.phase==='active'")
            expect(compact).to_be_visible()
            assert abs(note.bounding_box()['height']-box['height'])<1
            assert page.evaluate('document.documentElement.scrollWidth===innerWidth')
            page.evaluate("code=>{window.qaControlsExpectedClosedStreams=new Set(['/room/'+code+'/stream']);}",code)
            page.locator('#leave').tap()
            prompt=page.locator('#leave-accept')
            if prompt.is_visible():prompt.tap()
            expect(page.locator('#lobby')).to_be_visible(timeout=5000)
            expect(full).to_be_visible()
            expect(compact).to_be_hidden()
            assert orders[:2]==['room','start-round']
            print(kind,'390×844, full disclosure before/after; compact stable during room and match',box,board,flush=True)
