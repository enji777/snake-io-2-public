"""Loopback ordinary training and signed history without recent JS built-ins."""
import json
import os
from playwright.sync_api import expect, sync_playwright
from run import accepted, actor, app, join, safe_heading

DISABLE="delete Array.prototype.at;delete Object.hasOwn;"

def check(browser,origin,width):
    with actor(browser,origin,width,init_script=DISABLE) as (page,events):
        assert page.evaluate("typeof [].at==='undefined' && typeof Object.hasOwn==='undefined'")
        account='Compat_'+browser.browser_type.name
        created=page.request.post(origin+'/api/account/register',
                                  data={'username':account,'password':'disposable-local-probe-7253'})
        assert created.status==201
        room=join(page,'LegacyPaths','training')
        page.locator('#round-start').click()
        page.wait_for_function('()=>qaControls.frame?.phase==="active"&&qaControls.frame.self?.alive')
        safe_heading(page)
        accepted(page,lambda:page.keyboard.press('ArrowDown'),False)
        page.evaluate("r=>{window.qaControlsExpectedClosedStreams=new Set(['/room/'+r+'/stream'])}",room)
        page.locator('#leave').click()
        expect(page.locator('#lobby')).to_be_visible()
        assert events==['room','start-round','leave'],events
        page.goto(origin+'/profile',wait_until='domcontentloaded')
        assert page.evaluate("typeof [].at==='undefined' && typeof Object.hasOwn==='undefined'")
        arena=page.locator('#history-arena')
        expect(arena).to_be_visible()
        for value in ('ice','night'):
            with page.expect_response(lambda r:r.status==200 and 'arena='+value in r.url) as reply:
                arena.select_option(value)
            assert reply.value.request.method=='GET'
            expect(arena).to_have_value(value)
            expect(page.locator('#history-empty')).to_be_visible()
    return {'version':browser.version,'width':width,'trainingSteering':True,'signedHistoryFilters':True}

if __name__=='__main__':
    with sync_playwright() as pw,app() as origin:
        for engine,env,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
            config={'executable_path':os.environ[env]} if os.getenv(env) else {}
            with getattr(pw,engine).launch(**config) as browser:
                print(json.dumps(check(browser,origin,width)),flush=True)
