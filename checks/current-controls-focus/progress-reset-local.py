"""Loopback: server day controls the display; manually refresh without a write."""
import os,json
from playwright.sync_api import expect,sync_playwright
from run import app

with sync_playwright() as pw,app() as origin:
    for kind,key,width,zone,time in [('chromium','CHROMIUM',320,'Asia/Tokyo','09:00'),
                                     ('webkit','QA_WEBKIT',390,'America/New_York','19:00')]:
        with getattr(pw,kind).launch(executable_path=os.environ[key]) as browser:
            context=browser.new_context(viewport=dict(width=width,height=700),timezone_id=zone,service_workers='block')
            page=context.new_page()
            value=dict(accountId=7,level=1,levelXp=0,nextLevelXp=100,xp=20,balance=25,
              displayName='Player',daily=dict(claimed=True,coins=15),quests=[],day='2027-01-08',resetsAt=1799452800000)
            methods=[];held=[]
            def local(route):
                url=route.request.url
                if not url.startswith(origin+'/'):return route.abort()
                if url!=origin+'/api/account/progress':return route.continue_()
                methods.append(route.request.method)
                if len(methods)==2:held.append(route);return
                route.fulfill(json=value)
            context.route('**/*',local)
            page.goto(origin+'/progress')
            note=page.locator('#progress-reset-note')
            button=page.locator('#progress-refresh-day')
            expect(note).to_contain_text(time)
            expect(page.locator('#daily')).to_be_disabled()
            page.locator('#name').fill('Мой черновик')
            with page.expect_request(lambda r:r.url==origin+'/api/account/progress'):
                button.click()
            expect(button).to_have_attribute('aria-disabled','true')
            button.dispatch_event('click')
            assert len(held)==1 and methods==['GET','GET'],methods
            value.update(day='2027-01-09',resetsAt=1799539200000,daily=dict(claimed=False,coins=15))
            held.pop().fulfill(json=value)
            expect(button).not_to_have_attribute('aria-disabled','true')
            expect(button).to_be_focused()
            expect(note).to_contain_text(time)
            expect(page.locator('#daily')).to_be_enabled()
            expect(page.locator('#balance')).to_have_text('25')
            expect(page.locator('#name')).to_have_value('Мой черновик')
            value['resetsAt']+=1 # Do not present an invalid boundary from a partial response.
            button.click()
            expect(note).to_have_text('Обновление в 00:00 UTC.')
            assert page.evaluate('document.documentElement.scrollWidth===innerWidth')
            value.update(accountId=9,balance=99,displayName='Other')
            button.click()
            expect(page.locator('#content')).to_be_hidden()
            expect(page.locator('#msg')).to_contain_text('Аккаунт изменился')
            expect(page.locator('#progress-reopen')).to_be_focused()
            expect(page.locator('#balance')).not_to_have_text('99')
            assert methods==['GET']*4,methods
            print(json.dumps({'engine':kind,'width':width,'zone':zone,'time':time,'oneGetPerClick':True,
               'keptNameDraftAndFocus':True,'walletUnchanged':True,'invalidBoundaryFallsBack':True,'newAccountNotAdopted':True}),flush=True)
            context.close()
