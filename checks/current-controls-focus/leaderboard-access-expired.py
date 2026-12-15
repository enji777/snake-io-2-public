"""Loopback: verified gate expiry is distinct from a network failure."""
import json
import os
from playwright.sync_api import expect, sync_playwright
from run import app

def check(browser,origin,width):
    context=browser.new_context(viewport=dict(width=width,height=700))
    context.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
    try:
        page=context.new_page()
        state={'mode':'first'}
        requests=[]
        def board(r):
            requests.append((r.request.method,r.request.url.split('?')[1]))
            if state['mode']=='gate':
                r.fulfill(status=401,json={'error':'staging_access_required'})
            elif state['mode']=='temporary':
                r.fulfill(status=503,json={})
            else:
                r.fulfill(status=200,json={'period':'day','arena':'ice','rows':[dict(
                    place=1,name='ConfirmedSnake' if state['mode']=='first' else 'FreshSnake',
                    wins=1,best=20,matches=1)]})
        page.route(origin+'/api/account/leaderboard?period=day&arena=ice',board)
        page.goto(origin+'/leaderboard?period=day&arena=ice')
        rows=page.locator('#rows')
        retry=page.locator('#leaderboard-retry')
        link=page.locator('#board-access-link')
        expect(rows).to_contain_text('ConfirmedSnake')
        state['mode']='temporary'
        page.evaluate("()=>{const old=Date.now.bind(Date);Date.now=()=>old()+16000;dispatchEvent(new Event('online'));}")
        expect(retry).to_be_visible()
        expect(rows).to_contain_text('ConfirmedSnake')
        state['mode']='gate'
        retry.press('Enter')
        expect(link).to_be_focused()
        expect(rows.locator('tr')).to_have_count(0)
        expect(retry).to_be_hidden()
        expect(page.locator('#status')).to_contain_text('вход по коду')
        state['mode']='fresh'
        page.evaluate("dispatchEvent(new Event('online'))")
        expect(rows).to_contain_text('FreshSnake')
        expect(link).to_be_hidden()
        expect(page.locator('#period [data-value=day]')).to_be_focused()
        expect(page.locator('#arena [data-value=ice]')).to_have_attribute('aria-pressed','true')
        assert page.url==origin+'/leaderboard?period=day&arena=ice'
        assert requests==[('GET','period=day&arena=ice')]*4,requests
    finally:
        context.close()
    return {'version':browser.version,'width':width,'temporaryRowsPreserved':True,'gateRowsRetired':True,
            'filtersAndFocusRestored':True}

if __name__=='__main__':
    with sync_playwright() as pw,app() as origin:
        for engine,env,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
            config={'executable_path':os.environ[env]} if os.getenv(env) else {}
            with getattr(pw,engine).launch(**config) as browser:
                print(json.dumps(check(browser,origin,width)),flush=True)
