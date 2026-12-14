"""Loopback: a wrong-board success response cannot erase confirmed standings."""
import os
from playwright.sync_api import expect, sync_playwright
from run import app

def row(name,place=1):
    return {'place':place,'name':name,'wins':2,'best':31,'matches':4,'food':71}

with sync_playwright() as pw, app() as origin:
    for kind,key,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
        with getattr(pw,kind).launch(executable_path=os.environ[key]) as browser:
            page=browser.new_page(viewport=dict(width=width,height=700))
            page.add_init_script('Date.now=(()=>{const now=Date.now.bind(Date);return ()=>now()+(window.qaBoardOffset||0)})()')
            board=dict(period='week',arena=None,rows=[row('Подтверждённая неделя')])
            methods=[]
            page.route(origin+'/api/account/leaderboard?*',lambda r:(methods.append(r.request.method),r.fulfill(json=board)))
            page.goto(origin+'/leaderboard')
            tbody=page.locator('#rows')
            expect(tbody).to_contain_text('Подтверждённая неделя')
            tbody.locator('tr').evaluate('e=>window.previousBoardRow=e')
            board=dict(period='week',arena='ice',rows=[row('Чужая арена')])
            with page.expect_response(lambda r:r.url.startswith(origin+'/api/account/leaderboard?')):
                page.evaluate('()=>{window.qaBoardOffset=16000;document.dispatchEvent(new Event("visibilitychange"));}')
            expect(page.locator('#status')).to_contain_text('Показаны последние загруженные результаты')
            expect(tbody).not_to_contain_text('Чужая арена')
            assert tbody.locator('tr').evaluate('e=>e===window.previousBoardRow')
            retry=page.locator('#leaderboard-retry')
            board=dict(period='week',arena=None,rows=[row('Дубликат A'),row('Дубликат Б')])
            with page.expect_response(lambda r:r.url.startswith(origin+'/api/account/leaderboard?')):
                retry.press('Enter')
            expect(page.locator('#status')).to_contain_text('Показаны последние загруженные результаты')
            expect(tbody).not_to_contain_text('Дубликат')
            expect(retry).to_be_focused()
            board=dict(period='week',arena=None,rows=[row('Свежая неделя'),row('Второй игрок',2)])
            retry.press('Enter')
            expect(tbody.locator('tr')).to_have_count(2)
            expect(tbody).to_contain_text('Свежая неделя')
            expect(retry).to_be_hidden()
            expect(page.locator('#period [data-value=week]')).to_be_focused()
            assert methods==['GET']*4,methods
            print(kind,width,'wrong filters and duplicate places rejected; confirmed rows and retry focus kept',flush=True)
