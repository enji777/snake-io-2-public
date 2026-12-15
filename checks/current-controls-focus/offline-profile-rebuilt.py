"""The local profile is cancellable offline; credentials always require a fresh submit."""
import json
import os
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright
from run import app, actor


def check(browser,origin,width):
    with actor(browser,origin,width,touch=True) as (page,_):
        reads=[]; writes=[]
        page.on('request',lambda r: reads.append(r.method) if urlsplit(r.url).path=='/profile'
                else writes.append(urlsplit(r.url).path) if r.method=='POST' else None)
        dialog=page.locator('#shell-profile')
        note=dialog.locator('[data-profile-network-note]')
        opener=page.locator('#shell-account-button')
        profile=page.frame_locator('#shell-profile-frame')
        def offline():
            page.context.set_offline(True)
            page.wait_for_function('!navigator.onLine')
        def online():
            page.context.set_offline(False)
            page.wait_for_function('navigator.onLine')
        offline()
        opener.tap()
        expect(note).to_contain_text('Нет связи')
        dialog.locator('[data-shell-close]').tap()
        expect(dialog).to_be_hidden()
        online()
        assert reads==[] and writes==[]
        offline()
        opener.tap()
        expect(note).to_contain_text('Нет связи')
        online()
        expect(profile.locator('#auth')).to_be_visible()
        assert reads==['GET'] and writes==[]
        offline()
        profile.locator('#auth [name=username]').fill('LocalRebuiltPilot')
        password=profile.locator('#auth [name=password]')
        password.fill('local-profile-witness-only')
        register=profile.locator('#auth [value=register]')
        register.tap()
        password.press('Enter')
        expect(profile.locator('#status')).to_contain_text('Нет связи')
        expect(password).to_have_value('local-profile-witness-only')
        assert writes==[]
        online()
        expect(profile.locator('#status')).to_contain_text('Связь восстановлена')
        assert writes==[]
        with page.expect_response(lambda r:r.url==origin+'/api/account/register') as done:
            register.tap()
        assert done.value.status==201
        expect(profile.locator('#nick')).to_have_text('LocalRebuiltPilot')
        expect(password).to_have_value('')
        assert writes==['/api/account/register'] and reads==['GET']
        return dict(engine=browser.version,width=width,noOfflinePosts=True,oneProfileLoad=True)


if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,name,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
            with getattr(pw,kind).launch(executable_path=os.environ[name]) as browser,app() as origin:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
