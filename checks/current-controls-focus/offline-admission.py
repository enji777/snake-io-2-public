"""Loopback: an admission clicked offline stays a draft until a new explicit click."""
import json
import os

from playwright.sync_api import expect, sync_playwright
from run import actor, app


def check(browser, origin, width):
    with actor(browser, origin, width) as (page, _):
        room=page.locator('#room-name')
        password=page.locator('#room-password')
        submit=page.locator('#submit')
        room.fill('Матч у друзей')
        page.locator('#room-access').select_option('password')
        password.fill('fixture-room-pass')
        requests=[]
        def intercept(route):
            requests.append(route.request.method)
            if len(requests)==1 and route.request.post_data_json['roomName']=='Матч у друзей':
                route.continue_()
            else:
                route.abort()
        page.route(origin+'/room',intercept)
        page.evaluate("""() => {
          Object.defineProperty(navigator,'onLine',{configurable:true,value:false});
          window.dispatchEvent(new Event('offline'));
        }""")
        submit.press('Enter')
        expect(page.locator('#lobby-status')).to_have_text(
            'Нет связи. Запрос не отправлен. Подключись к интернету и попробуй снова.',timeout=1700
        )
        assert requests==[]
        expect(submit).to_be_focused()
        expect(room).to_have_value('Матч у друзей')
        expect(password).to_have_value('fixture-room-pass')
        page.evaluate("""()=>{
          delete navigator.onLine;
          dispatchEvent(new Event('online'));
        }""")
        assert requests==[]
        with page.expect_response(lambda r:r.url==origin+'/room' and r.request.method=='POST') as admitted:
            submit.press('Enter')
        assert admitted.value.status==201
        expect(page.locator('#status')).to_have_text('В сети')
        expect(page.locator('#room-display-name')).to_have_text('Матч у друзей')
        assert requests==['POST']
        return dict(engine=browser.version,width=width,noOfflineAttempt=True,
                    passwordDraftKept=True,explicitAttemptOnly=True)


if __name__=='__main__':
    with sync_playwright() as pw,app() as origin:
        rows=[]
        for kind,name,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            opts={'executable_path':os.environ[name]} if os.getenv(name) else {}
            with getattr(pw,kind).launch(**opts) as browser:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
