"""Loopback: one settings action selects measuring, without starting a round."""
import json
import os
from playwright.sync_api import expect, sync_playwright
from run import actor, app

def check(browser,origin,width):
    with actor(browser,origin,width,touch=True) as (page,events):
        settings=page.locator('#arcade-settings')
        settings.locator('summary').press('Enter')
        action=page.locator('#open-measured-training')
        setting=page.locator('#pref-frame-detail')
        start=page.locator('#round-start')
        expect(action).to_be_visible()
        expect(setting).not_to_be_checked()
        page.evaluate("""() => Object.defineProperty(navigator,'onLine',{configurable:true,value:false})""")
        action.press('Enter')
        expect(page.locator('#lobby-status')).to_contain_text('Запрос не отправлен')
        expect(setting).not_to_be_checked()
        assert events==[]
        page.evaluate("delete navigator.onLine")
        before=page.locator('#arcade-hero').get_attribute('data-arena')
        page.locator('#arcade-arena-swap').click()
        expected_arena='ice' if before=='night' else 'night'
        expect(page.locator('#arcade-hero')).to_have_attribute('data-arena',expected_arena)
        requests=[]
        page.on('request',lambda r:requests.append(r.post_data_json) if r.url==origin+'/room' and r.method=='POST' else None)
        with page.expect_response(lambda r:r.url==origin+'/room' and r.request.method=='POST') as admitted:
            action.press('Enter')
        assert admitted.value.status==201
        room=admitted.value.json()['room']
        expect(start).to_be_visible()
        expect(page.locator('#status')).to_have_text('В сети')
        assert len(requests)==1 and requests[0]['arena']==expected_arena,requests
        assert events==['room']
        assert page.evaluate("JSON.parse(localStorage.getItem('snake.preferences.v1')).frameDetail") is True
        expect(page.locator('#frame-detail')).to_be_hidden()
        page.evaluate("r=>{window.qaControlsExpectedClosedStreams=new Set(['/room/'+r+'/stream'])}",room)
        page.locator('#leave').press('Enter')
        expect(page.locator('#lobby')).to_be_visible()
        expect(settings).to_have_attribute('open','')
        expect(action).to_be_focused()
        expect(setting).to_be_checked()
        expect(page.locator('#open-training-report')).to_be_hidden()
        assert 'start-round' not in events
        return dict(engine=browser.browser_type.name,width=width,explicitAdmission=True,
            automaticRound=False,returnsFocus=True,offlineDidNotSend=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        for engine,width,exe in [('chromium',320,os.environ['CHROMIUM']),('webkit',390,os.environ['QA_WEBKIT'])]:
            with getattr(pw,engine).launch(executable_path=exe) as browser,app() as origin:
                print(json.dumps(check(browser,origin,width)),flush=True)
