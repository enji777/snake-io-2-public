"""Known room roster, host handoff and reconnect with actual browser clients."""
import json
import os

from playwright.sync_api import expect, sync_playwright
from run import actor, app, join


with app() as origin,sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),headless=True,
                               args=['--no-proxy-server','--disable-dev-shm-usage'])
    with actor(browser,origin,1280) as (host,_), actor(browser,origin,320,touch=True) as (next_host,_), actor(browser,origin,390,touch=True) as (third,_):
        def roster(page):
            return page.locator('#waiting-roster')
        def allow_deliberate_close(page):
            page.evaluate("""() => {
              const seat=JSON.parse(sessionStorage.getItem('snake.resume.v1'));
              window.qaControlsExpectedClosedStreams=new Set(['/room/'+seat.room+'/stream']);
            }""")
        join(host,'Первый ведущий')
        code=host.locator('#room-code').inner_text()
        join(next_host,'Второй ведущий',friend=code,touch=True)
        join(third,'Третий игрок',friend=code,touch=True)
        for page in (host,next_host,third):
            expect(roster(page)).to_be_visible()
            expect(roster(page).locator('#waiting-roster-title')).to_have_text('В комнате: 3')
            expect(roster(page).locator('.waiting-roster-name')).to_have_text(
                ['Первый ведущий','Второй ведущий','Третий игрок'])
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        own=roster(next_host).get_by_text('Второй ведущий',exact=True).locator('..')
        expect(own.locator('.waiting-roster-label')).to_have_text('Ты')
        original=next_host.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1'))")
        assert original['room']==code
        allow_deliberate_close(next_host)
        next_host.context.set_offline(True)
        expect(roster(next_host)).to_be_hidden(timeout=5500)
        next_host.context.set_offline(False)
        expect(roster(next_host).locator('#waiting-roster-title')).to_have_text('В комнате: 3',timeout=6500)
        assert next_host.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1'))")==original
        next_host.evaluate('window.qaControlsExpectedClosedStreams.clear()')
        allow_deliberate_close(host)
        host.locator('#leave').click()
        expect(roster(next_host).locator('#waiting-roster-title')).to_have_text('В комнате: 2')
        expect(own.locator('.waiting-roster-label')).to_have_text('Ты · хозяин')
        expect(roster(third).get_by_text('Второй ведущий',exact=True).locator('..').locator('.waiting-roster-label')).to_have_text('Хозяин')
        expect(roster(third).get_by_text('Первый ведущий',exact=True)).to_have_count(0)
        expect(third.locator('#round-start')).to_be_hidden()
        next_host.locator('#round-start').tap()
        for page in (next_host,third):
            expect(roster(page)).to_be_hidden()
            page.wait_for_function("() => qaControls.frame?.phase==='active'")
        for page in (next_host,third):
            expect(page.locator('#round-results li')).to_have_count(2,timeout=24000)
            expect(roster(page)).to_be_hidden()
        def final(page):
            return [row.replace(' (ты)','') for row in page.locator('#round-results li').all_text_contents()]
        assert final(next_host)==final(third)
        allow_deliberate_close(third)
        third.locator('#leave').tap()
        expect(third.locator('#lobby')).to_be_visible()
        third.locator('#friend-code').fill('')
        third.locator('#solo').tap()
        expect(third.locator('#status')).to_have_text('В сети')
        expect(roster(third).locator('#waiting-roster-title')).to_have_text('В комнате: 1')
        allow_deliberate_close(third)
        third.locator('#leave').tap()
        expect(third.locator('#lobby')).to_be_visible()
        third.locator('#quick').tap()
        expect(third.locator('#quick-tag')).to_be_visible()
        expect(third.locator('#quick-wait')).to_be_visible()
        expect(roster(third)).to_be_hidden()
    print(json.dumps({'chromium':browser.version,'viewports':[1280,320,390],'hostLabelsAgree':True,
                      'sameSeatAfterOffline':True,'rosterHiddenDuringOutageAndPlay':True,'identicalFinal':True,'quickKeptSeparate':True,'trainingNoBotInPeopleCount':True}))
    browser.close()
