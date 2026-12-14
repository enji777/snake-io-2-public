"""Inject an advisory estimator only; observe the real browser offline UI."""
from os import environ
from playwright.sync_api import expect, sync_playwright
from run import actor, app, join

with sync_playwright() as pw, app() as origin:
    for kind,key,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
        with getattr(pw,kind).launch(executable_path=environ[key]) as browser, actor(browser,origin,width,True) as (page,events):
            def force_advisory(route):
                reply=route.fetch()
                source=reply.text().replace('export function makeSnapshotLag(){','function realSnapshotLag(){',1)
                source+="\nexport function makeSnapshotLag(){return {observe(){return true},reset(){}};}\n"
                route.fulfill(response=reply,body=source)
            page.route(origin+'/recovery.js',force_advisory)
            page.reload(wait_until='domcontentloaded')
            join(page,'QALinkAdvice',mode='sandbox',touch=True)
            quality=page.locator('#link-quality')
            expect(quality).to_have_text('Обновления игры запаздывают')
            response=page.locator('#response')
            page.locator('#board').focus()
            page.keyboard.press('ArrowUp')
            expect(response).to_contain_text('мс · отклик игры')
            immediate=page.evaluate("""() => {
              Object.defineProperty(navigator,'onLine',{configurable:true,value:false});
              window.dispatchEvent(new Event('offline'));
              return document.querySelector('#link-quality').textContent;
            }""")
            assert immediate=='',('stale advisory after offline event',immediate)
            assert response.text_content()=='Отклик игры …',('stale numeric latency during offline',response.text_content())
            expect(page.locator('#status')).to_have_text('Устройство без интернета')
            expect(quality).to_have_text('')
            tick=page.evaluate('qaControls.frame.tick')
            page.wait_for_function('t=>qaControls.frame.tick>=t+3',arg=tick)
            expect(quality).to_have_text('')
            page.evaluate("""() => {delete navigator.onLine;window.dispatchEvent(new Event('online'));}""")
            expect(page.locator('#status')).to_have_text('В сети')
            expect(quality).to_have_text('Обновления игры запаздывают')
            expect(response).to_have_text('Отклик игры …')
            page.keyboard.press('ArrowLeft')
            expect(response).to_contain_text('мс · отклик игры')
            assert events==['room']
            print(kind,width,'cleared stale advisory during offline frames; fresh play can display again',flush=True)
