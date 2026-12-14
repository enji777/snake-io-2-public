"""Loopback public progress page: verified readback does not reset keyboard position."""
import os
from playwright.sync_api import expect, sync_playwright
from run import app

with sync_playwright() as pw,app() as origin:
    for kind,key,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
        with getattr(pw,kind).launch(executable_path=os.environ[key]) as browser:
            context=browser.new_context(viewport=dict(width=width,height=700))
            page=context.new_page()
            page.set_default_timeout(6000)
            response=dict(accountId=7,level=1,levelXp=0,nextLevelXp=100,xp=20,balance=25,
                          displayName='Player',daily=dict(claimed=False,coins=15),
                          quests=[dict(id='first',title='Раунд',done=True,claimed=False,coins=5,goal=1,progress=1)])
            methods=[]
            context.route(origin+'/api/account/progress',lambda r:(methods.append(r.request.method),r.fulfill(json=response)))
            page.goto(origin+'/progress')
            quest=page.locator('[data-progress-quest=first]')
            expect(quest).to_be_enabled()
            quest.focus()
            quest.evaluate('e=>window.firstQuestButton=e')
            park="""()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});
                        document.dispatchEvent(new Event('visibilitychange'));}"""
            show="""()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));}"""
            def refresh():
                page.evaluate(park)
                expect(page.locator('#content')).to_be_hidden()
                with page.expect_response(lambda r:r.url==origin+'/api/account/progress'):
                    page.evaluate(show)
                expect(page.locator('#content')).to_be_visible()
            refresh()
            expect(quest).to_be_focused()
            assert quest.evaluate('e=>e===window.firstQuestButton')
            response['quests'][0]['claimed']=True
            refresh()
            expect(quest).to_be_disabled()
            expect(page.locator('#quests li')).to_be_focused()
            # Returning must not drag the keyboard away from the top nav.
            page.evaluate(park)
            nav=page.get_by_role('link',name='В игру')
            nav.focus()
            with page.expect_response(lambda r:r.url==origin+'/api/account/progress'):
                page.evaluate(show)
            expect(page.locator('#content')).to_be_visible()
            expect(nav).to_be_focused()
            assert methods==['GET']*4,methods
            print(kind,width,'unchanged node, same quest fallback, no writes or stolen focus',flush=True)
            context.close()
