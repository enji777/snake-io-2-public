"""Loopback profile: explicit owner mismatch hides the former history immediately."""
import json
import os
from playwright.sync_api import expect, sync_playwright
from run import actor, app

def check(browser,origin,width):
    with actor(browser,origin,width) as (page,events):
        made=page.request.post(origin+'/api/account/register',
             data={'username':'HistoryOwner'+browser.browser_type.name,'password':'disposable-lab-1570'})
        assert made.status==201
        own=page.request.get(origin+'/api/account/me').json()
        row={'time':1730000000000,'arena':'ice','rank':1,'players':2,'score':431,'coins':10}
        stage={'hold':False}
        writes=[]
        page.on('request',lambda r:writes.append(r.method) if r.method in ('POST','PATCH','DELETE','PUT') else None)
        def me(route):
            if stage['hold']:
                route.fulfill(status=503,json={})
                return
            route.fulfill(status=200,json={**own,'recentMatches':[{**row,'score':617 if stage.get('recovered') else 431}]})
        def mismatched(route):
            stage['hold']=True
            route.fulfill(status=200,headers={'X-Snake-Account-Id':str(own['id']+1)},
                          json={'matches':[{**row,'score':962}],'nextCursor':None})
        page.route(origin+'/api/account/me',me)
        page.route(origin+'/api/account/history?arena=ice',mismatched)
        page.goto(origin+'/profile')
        results=page.locator('#matches')
        expect(results).to_contain_text('431')
        selector=page.locator('#history-arena')
        selector.select_option('ice')
        expect(page.locator('#profile-read-status')).to_contain_text('Данные профиля скрыты.')
        for name in ('profile','shop','history','account-settings'):
            expect(page.locator('#'+name)).to_be_hidden()
        expect(results.locator('li')).to_have_count(0)
        expect(selector).to_be_disabled()
        retry=page.locator('#profile-read-retry')
        expect(retry).to_be_visible()
        assert '962' not in results.inner_text()
        stage.update(hold=False,recovered=True)
        retry.click()
        expect(results).to_contain_text('617')
        assert '431' not in results.inner_text()
        expect(selector).to_be_enabled()
        assert not writes and not events
    return {'version':browser.version,'width':width,'previousProfileHiddenUntilVerified':True,'foreignRowsNeverPainted':True,'writes':0}

def expired(browser,origin,width):
    with actor(browser,origin,width) as (page,events):
        made=page.request.post(origin+'/api/account/register',
             data={'username':'ExpiredOwner'+browser.browser_type.name,'password':'disposable-lab-6300'})
        assert made.status==201
        own=page.request.get(origin+'/api/account/me').json()
        end={'now':False}
        writes=[]
        page.on('request',lambda r:writes.append(r.method) if r.method in ('POST','PATCH','DELETE','PUT') else None)
        def me(route):
            if end['now']:
                route.fulfill(status=401,json={'error':'login_required'})
            else:
                route.fulfill(status=200,json=own)
        def expire(route):
            end['now']=True
            route.fulfill(status=401,json={'error':'login_required'})
        page.route(origin+'/api/account/me',me)
        page.route(origin+'/api/account/history?arena=ice',expire)
        page.goto(origin+'/profile')
        selector=page.locator('#history-arena')
        expect(selector).to_be_visible()
        selector.focus()
        selector.select_option('ice')
        expect(page.locator('#status')).to_have_text('Сеанс закончился. Войди снова, чтобы открыть профиль.')
        expect(page.locator('#auth input[name=username]')).to_be_focused()
        for name in ('profile','shop','history','account-settings'):
            expect(page.locator('#'+name)).to_be_hidden()
        assert not writes and not events
    return {'version':browser.version,'width':width,'expiredSessionExplained':True,'focusMovedToLogin':True,'writes':0}

def gate_expired(browser,origin,width):
    with actor(browser,origin,width) as (page,events):
        made=page.request.post(origin+'/api/account/register',
             data={'username':'GateOwner'+browser.browser_type.name,'password':'disposable-lab-6413'})
        assert made.status==201
        writes=[]
        page.on('request',lambda r:writes.append(r.method) if r.method in ('POST','PATCH','DELETE','PUT') else None)
        page.goto(origin+'/profile')
        expect(page.locator('#profile')).to_be_visible()
        page.locator('#history-arena').focus()
        gate='**/api/account/me'
        page.route(gate,lambda route:route.fulfill(status=401,json={'error':'staging_access_required'}))
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        access=page.locator('#profile-access-link')
        expect(access).to_be_focused()
        for name in ('profile','shop','history','account-settings','auth'):
            expect(page.locator('#'+name)).to_be_hidden()
        page.unroute(gate)
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        expect(page.locator('#profile')).to_be_visible()
        expect(page.locator('#nick')).to_be_focused()
        expect(access).to_be_hidden()
        assert not writes and not events
    return {'version':browser.version,'width':width,'expiredGateParked':True,'focusAndVerifiedProfileRestored':True,'writes':0}

if __name__=='__main__':
    with sync_playwright() as pw,app() as origin:
        for engine,env,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
            config={'executable_path':os.environ[env]} if os.getenv(env) else {}
            with getattr(pw,engine).launch(**config) as browser:
                print(json.dumps(check(browser,origin,width)),flush=True)
                print(json.dumps(expired(browser,origin,width)),flush=True)
                print(json.dumps(gate_expired(browser,origin,width)),flush=True)
