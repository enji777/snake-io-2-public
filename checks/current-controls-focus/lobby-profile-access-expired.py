"""Loopback: the lobby retires the old wallet and only its auto-filled nick."""
import json
import os
from playwright.sync_api import expect, sync_playwright
from run import actor, app

def check(browser,origin,width,manual):
    with actor(browser,origin,width) as (page,events):
        name='Pilot'+browser.browser_type.name+('Manual' if manual else 'Auto')
        r=page.request.post(origin+'/api/account/register',
             data={'username':name,'password':'disposable-lab-6319'})
        assert r.status==201
        own=page.request.get(origin+'/api/account/me').json()
        own.update(displayName='Автоимя',balance=37,equipped=None)
        expired={'now':False}
        writes=[]
        page.on('request',lambda r:writes.append(r.method) if r.method in ('POST','PATCH','DELETE','PUT') else None)
        def me(route):
            if expired['now']:route.fulfill(status=401,json={'error':'staging_access_required'})
            else:route.fulfill(status=200,json=own)
        page.route('**/api/account/me',me)
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        expect(page.locator('#shell-player')).to_have_text(name)
        expect(page.locator('#shell-balance')).to_have_text('37 монет')
        nick=page.locator('[name=nick]')
        preset=nick.input_value()
        assert preset
        if manual:nick.fill('Мой черновик')
        button=page.locator('#shell-account-button')
        link=page.locator('#shell-account-access')
        button.focus()
        expired['now']=True
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        expect(link).to_be_focused()
        expect(page.locator('#shell-player')).to_have_text('Профиль недоступен')
        expect(page.locator('#shell-balance')).to_be_hidden()
        expect(page.locator('#shell-balance')).to_be_empty()
        expect(nick).to_have_value('Мой черновик' if manual else '')
        expired['now']=False
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        expect(button).to_be_enabled()
        expect(button).to_be_focused()
        expect(page.locator('#shell-balance')).to_have_text('37 монет')
        expect(nick).to_have_value('Мой черновик' if manual else preset)
        assert not writes and not events
    return {'version':browser.version,'width':width,'manualDraft':manual,'gateRestoresVerifiedSummary':True,'writes':0}

if __name__=='__main__':
    with sync_playwright() as pw,app() as origin:
        for engine,env,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
            config={'executable_path':os.environ[env]} if os.getenv(env) else {}
            with getattr(pw,engine).launch(**config) as browser:
                for manual in (False,True):print(json.dumps(check(browser,origin,width,manual)),flush=True)
