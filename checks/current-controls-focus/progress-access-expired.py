"""Loopback: distinguish stand gate from logout; no reward replay."""
import json
import os
from playwright.sync_api import expect, sync_playwright
from run import app

STATE=dict(accountId=7,level=1,levelXp=0,nextLevelXp=100,xp=20,balance=25,
           displayName='Player',daily=dict(claimed=False,coins=15),quests=[])
GATED={'error':'staging_access_required'}
PARK="""()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});
 document.dispatchEvent(new Event('visibilitychange'));}"""
SHOW="""()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));}"""

def check(browser,origin,width):
    context=browser.new_context(viewport=dict(width=width,height=700))
    context.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
    try:
        page=context.new_page()
        gate={'active':True}
        requests=[]
        def progress(r):
            requests.append(('progress',r.request.method))
            r.fulfill(status=401 if gate['active'] else 200,json=GATED if gate['active'] else STATE)
        def daily(r):
            requests.append(('daily',r.request.method))
            gate['active']=True
            r.fulfill(status=401,json=GATED)
        page.route(origin+'/api/account/progress',progress)
        page.route(origin+'/api/account/daily',daily)
        page.goto(origin+'/progress')
        link=page.locator('#progress-access-link')
        expect(link).to_be_visible()
        expect(page.locator('#login')).to_be_hidden()
        assert requests==[('progress','GET')]
        gate['active']=False
        page.evaluate(PARK)
        page.evaluate(SHOW)
        expect(page.locator('#content')).to_be_visible()
        name=page.locator('#name')
        name.fill('Новый черновик')
        page.locator('#daily').press('Enter')
        expect(link).to_be_focused()
        expect(page.locator('#content')).to_be_hidden()
        expect(page.locator('#login')).to_be_hidden()
        expect(page.locator('#msg')).to_contain_text('вход по коду')
        gate['active']=False
        page.evaluate(PARK)
        page.evaluate(SHOW)
        expect(page.locator('#content')).to_be_visible()
        expect(link).to_be_hidden()
        expect(name).to_have_value('Новый черновик')
        expect(page.locator('#balance')).to_have_text('25')
        assert requests==[('progress','GET'),('progress','GET'),('daily','POST'),('progress','GET')],requests
    finally:
        context.close()
    return {'version':browser.version,'width':width,'gateDistinctFromLogout':True,'draftKept':True,'noRewardReplay':True}

if __name__=='__main__':
    with sync_playwright() as pw,app() as origin:
        for engine,env,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
            config={'executable_path':os.environ[env]} if os.getenv(env) else {}
            with getattr(pw,engine).launch(**config) as browser:
                print(json.dumps(check(browser,origin,width)),flush=True)
