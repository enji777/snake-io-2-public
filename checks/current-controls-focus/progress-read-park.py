"""A suspended ordinary progress GET never blocks the next tab return."""
import os
from playwright.sync_api import expect, sync_playwright
from run import app

with sync_playwright() as pw:
    for kind,key,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
        with app('public-short-lobby-fixture.mjs') as origin, getattr(pw,kind).launch(executable_path=os.environ[key]) as browser:
            context=browser.new_context(viewport={'width':width,'height':650},has_touch=True,is_mobile=True)
            assert context.request.post(origin+'/api/account/register',data={'username':'ProgressPark','password':'only-loopback-fixture-password'}).status==201
            account=context.request.get(origin+'/api/account/progress').json()
            reward=context.request.post(origin+'/api/account/daily',data={},headers={'X-Snake-Account-Id':str(account['accountId'])})
            assert reward.ok and reward.json()['balance']==115
            page=context.new_page()
            page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
            held=[];reads=[];writes=[]
            def intercept(route):
                reads.append(route)
                if len(reads) in (2,4):
                    result=route.fetch()
                    assert result.ok
                    held.append((route,result))
                else:route.continue_()
            page.route(origin+'/api/account/progress',intercept)
            page.on('request',lambda r:writes.append(r.url) if r.method=='POST' else None)
            page.goto(origin+'/progress')
            name=page.locator('#name')
            content=page.locator('#content')
            expect(content).to_be_visible()
            name.fill('Новый черновик')
            balance=page.locator('#balance').inner_text()
            def changed(hidden):
                page.evaluate("""hidden=>{
                  Object.defineProperty(document,'hidden',{configurable:true,value:hidden});
                  document.dispatchEvent(new Event('visibilitychange'));
                }""",hidden)
            changed(True)
            expect(content).to_be_hidden()
            changed(False)
            page.wait_for_function("()=>document.querySelector('#msg').textContent==='Загружаем прогресс…'")
            for _ in range(25):
                if held:break
                page.wait_for_timeout(20)
            assert len(held)==1
            changed(True)
            changed(False)
            expect(content).to_be_visible(timeout=1400)
            expect(name).to_have_value('Новый черновик')
            expect(page.locator('#balance')).to_have_text(balance)
            assert len(reads)==3 and writes==[]
            try:
                route,result=held[0]
                route.fulfill(status=200,json={**result.json(),'balance':int(balance)+77})
            except Exception:
                pass  # The browser can already have cancelled this response.
            page.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
            expect(content).to_be_visible()
            expect(name).to_have_value('Новый черновик')
            expect(page.locator('#balance')).to_have_text(balance)
            assert len(reads)==3 and writes==[]
            print(kind,width,'fresh account read did not wait for held request; draft and balance retained',flush=True)
            changed(True)
            changed(False)
            for _ in range(25):
                if len(held)==2:break
                page.wait_for_timeout(20)
            assert len(held)==2
            changed(True)
            assert context.request.post(origin+'/api/account/register',data={
                'username':'NewProgressPark','password':'only-loopback-fixture-password'}).status==201
            changed(False)
            reopen=page.locator('#progress-reopen')
            expect(reopen).to_be_visible(timeout=1400)
            expect(content).to_be_hidden()
            expect(name).to_have_value('')
            assert len(reads)==5 and writes==[]
            try:
                route,result=held[1]
                route.fulfill(response=result)
            except Exception:
                pass
            expect(content).to_be_hidden()
            reopen.click()
            expect(content).to_be_visible()
            expect(page.locator('#balance')).to_have_text('100')
            expect(name).to_have_value('')
            assert len(reads)==6 and writes==[]
            print(kind,width,'account switch hid old balance and required explicit reopen',flush=True)
