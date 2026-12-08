"""Loopback browser coverage of a transient outer account summary failure."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app

def check(browser,origin,width):
    with actor(browser,origin,width) as (page,events):
        state={'calls':0,'failures':1}
        def summary(route):
            state['calls']+=1
            if state['failures']:
                state['failures']-=1
                route.fulfill(status=503,content_type='application/json',body='{}')
            else:
                route.continue_()
        page.route('**/api/account/me',summary)
        page.reload(wait_until='domcontentloaded')
        status=page.locator('#shell-account-status')
        expect(status).to_contain_text('временно недоступен',timeout=2000)
        expect(status).to_be_empty(timeout=7500)
        assert state['calls']==2,state
        assert not events
        return dict(engine=browser.version,width=width,recovered=True,requests=state['calls'])

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,width in [('chromium',320),('webkit',768)]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app() as origin:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
