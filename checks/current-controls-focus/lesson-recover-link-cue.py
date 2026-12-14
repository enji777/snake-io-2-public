"""Loopback lesson does not offer a stale action during a browser offline hint."""
import os
from playwright.sync_api import expect, sync_playwright
from run import actor, app

with sync_playwright() as pw:
    for kind,key,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
        with getattr(pw,kind).launch(executable_path=os.environ[key]) as browser,app('lesson-boost-fixture.mjs') as origin:
            with actor(browser,origin,width,True) as (page,events):
                page.locator('#arcade-help-link').click()
                page.locator('#lesson-enter').click()
                expect(page.locator('#status')).to_have_text('В сети')
                page.locator('#round-start').click()
                hud=page.locator('#training-lesson')
                cue=page.locator('#training-lesson-text')
                expect(cue).to_contain_text('1/4')
                assert page.evaluate('document.documentElement.scrollWidth===innerWidth')
                identity=page.evaluate("sessionStorage.getItem('snake.resume.v1')")
                page.evaluate("""() => {
                  Object.defineProperty(navigator,'onLine',{configurable:true,value:false});
                  dispatchEvent(new Event('offline'));
                }""")
                expect(hud).to_be_visible()
                expect(hud).to_have_attribute('data-awaiting-lesson','')
                expect(cue).to_contain_text('Ждём связи')
                expect(page.locator('#boost')).to_be_disabled()
                page.evaluate("()=>{delete navigator.onLine;dispatchEvent(new Event('online'));}")
                expect(page.locator('#status')).to_have_text('В сети',timeout=6500)
                expect(cue).to_contain_text('1/4')
                expect(hud).not_to_have_attribute('data-awaiting-lesson','')
                expect(hud).to_have_attribute('data-step','turn')
                assert page.evaluate("sessionStorage.getItem('snake.resume.v1')")==identity
                page.locator('#training-lesson-close').click()
                expect(hud).to_be_hidden()
                assert events in (['room','start-round'],['room','start-round','resume']),events
                print(kind,width,'offline cue, same lesson step and seat on fresh data, local skip',flush=True)
