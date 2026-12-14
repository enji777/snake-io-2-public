"""A keyboard retry after a retained full board never leaves focus offscreen."""
import os
from playwright.sync_api import expect, sync_playwright
from run import actor, app

with sync_playwright() as pw:
    for kind,key,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
        with app('public-short-lobby-fixture.mjs') as origin, getattr(pw,kind).launch(executable_path=os.environ[key]) as browser, actor(browser,origin,width,True) as (page,admissions):
            page.set_viewport_size(dict(width=width,height=390))
            table=[{'place':i,'name':f'Проверочный игрок {i}','wins':3,'best':31,'matches':4,'food':71} for i in range(1,21)]
            count=[]
            def intercept(route):
                count.append(1)
                if len(count)==2:
                    route.fulfill(status=503,json={'error':'temporarily_unavailable'})
                else:
                    route.fulfill(status=200,json={'period':'week','arena':None,'rows':table})
            page.route(origin+'/api/account/leaderboard?*',intercept)
            page.goto(origin+'/leaderboard')
            rows=page.locator('#rows tr')
            expect(rows).to_have_count(20)
            page.evaluate("""() => {
              const real=Date.now.bind(Date),time=real();
              Date.now=()=>time+16000;
              document.dispatchEvent(new Event('visibilitychange'));
              Date.now=real;
            }""")
            retry=page.locator('#leaderboard-retry')
            expect(retry).to_be_visible()
            expect(rows).to_have_count(20)
            retry.focus()
            expect(retry).to_be_focused()
            retry.evaluate('e=>e.scrollIntoView({block:"start",behavior:"instant"})')
            selected=page.locator('#period button[aria-pressed="true"]')
            assert selected.bounding_box()['y']<0
            retry.press('Enter')
            expect(retry).to_be_hidden()
            expect(selected).to_be_focused()
            expect(rows).to_have_count(20)
            rect=selected.bounding_box()
            assert rect and 0<=rect['y']<=390-rect['height'],'retry restored focus offscreen'
            assert len(count)==3 and admissions==[]
            print(kind,width,'retry kept a full board and returned to a visible selected filter',flush=True)
