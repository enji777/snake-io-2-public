"""QA-16/17: failed room entry preserves keyboard position."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app

def check(browser,origin,width):
    with actor(browser,origin,width) as (page,events):
        name=page.locator('[name=nick]')
        room=page.locator('[name=room]')
        room.fill('ZZZZZZ')
        submit=page.locator('#submit')
        expect(submit).to_have_text('Войти в комнату')
        with page.expect_response(lambda r:r.url==origin+'/room' and r.status==404):
            submit.press('Enter')
        expect(page.locator('#lobby-status')).to_have_text('Комната не найдена или уже закрылась.')
        expect(submit).to_be_focused()
        assert events==['room']
        pending=[]
        page.route(origin+'/room',lambda route:pending.append(route))
        submit.press('Enter')
        expect(submit).to_be_disabled()
        name.focus()
        expect(name).to_be_focused()
        # Playwright's sync loop must deliver the application's pending fetch
        # before the test releases it.
        for _ in range(25):
            if pending:break
            page.wait_for_timeout(20)
        assert len(pending)==1
        with page.expect_response(lambda r:r.url==origin+'/room' and r.status==404):
            pending[0].continue_()
        expect(submit).to_be_enabled()
        expect(name).to_be_focused()
        assert events==['room','room']
        page.unroute(origin+'/room')
        room.fill('')
        with page.expect_response(lambda r:r.url==origin+'/room' and r.status==201):
            submit.press('Enter')
        expect(page.locator('#board')).to_be_focused()
        expect(page.locator('#status')).to_have_text('В сети')
        assert events==['room','room','room']
    return dict(engine=browser.version,width=width,failedJoinRestoresFocus=True,
        neverStealsFocus=True,newRoomFocusesBoard=True,exactExplicitAdmissions=3)

if __name__=='__main__':
    kind=os.environ['QA_ENGINE'];width={'chromium':320,'webkit':768}[kind]
    opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
    with sync_playwright() as pw,getattr(pw,kind).launch(**opts) as browser,app() as origin:
        print(json.dumps(check(browser,origin,width),ensure_ascii=False),flush=True)
