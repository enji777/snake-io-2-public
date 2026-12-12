"""Two independent browsers per case on an owned public-beta loopback."""
import json
import os
import select
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
ROOT=Path(os.environ.get('QA_ROOT',Path(__file__).resolve().parents[2]))
BASELINE=os.environ.get('QA_BASELINE')=='1'
NODE="""import {makePublicBeta} from './deploy/public-beta.mjs';
 const app=makePublicBeta({secure:false,gameplayV2:true});
 app.listen(0,'127.0.0.1',()=>console.log(app.address().port));
 process.once('SIGTERM',()=>void app.stop());"""
SECRET='synthetic-code'

def pages(browser,origin,width):
    context=browser.new_context(viewport={'width':width,'height':844},has_touch=width<500,is_mobile=width<500)
    context.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
    page=context.new_page()
    page.goto(origin)
    return context,page

def check(browser,origin,width):
    cases=[]
    for access,mode in [('code','sandbox'),('open','sandbox'),('password','timed')]:
        h,host=pages(browser,origin,width)
        v,visitor=pages(browser,origin,width)
        try:
            errors=[[],[]]
            for p,errs in zip([host,visitor],errors):
                p.on('pageerror',lambda e,errs=errs:errs.append(str(e)))
            visitor_orders=[]
            visitor.on('request',lambda r:visitor_orders.append(r.method) if r.url==origin+'/room' and r.method=='POST' else None)
            visitor.bring_to_front()
            with visitor.expect_response(lambda r:r.url==origin+'/rooms' and r.status==200):
                visitor.locator('#room-directory summary').click()
            host.bring_to_front()
            initial=host.locator('#room-access')
            if not initial.is_visible():host.locator('#arcade-room-jump').click()
            host.locator('#room-mode').select_option(mode)
            preview=host.locator('#room-listing-preview-note')
            shortcut=host.locator('#room-listing-make-open')
            if not BASELINE:
                expect(preview).to_contain_text('Друг не увидит её в списке')
                host.locator('#room-name').fill('Проверка '+access)
                orders=[]
                host.on('request',lambda r:orders.append(r.method) if r.url==origin+'/room' and r.method=='POST' else None)
                if access=='open':
                    expect(shortcut).to_be_visible()
                    assert shortcut.bounding_box()['height']>=44
                    shortcut.click()
                    expect(initial).to_be_focused()
                    expect(initial).to_have_value('open')
                    expect(preview).to_contain_text('Присоединиться сможет любой')
                    expect(shortcut).to_be_hidden()
                    expect(host.locator('#room-name')).to_have_value('Проверка '+access)
                    assert not orders and not host.locator('#game').is_visible()
                elif access=='password':
                    initial.select_option(access)
                    expect(preview).to_contain_text('Для входа нужен пароль')
                    expect(shortcut).to_be_hidden()
                else:
                    expect(initial).to_have_value('code')
            elif access!='code':initial.select_option(access)
            else:expect(initial).to_have_value('code')
            if not BASELINE:
                expect(host.locator('#room-access-note')).to_contain_text(
                    'не появится у друга' if access=='code' else 'будет видно в списке')
            if access=='password':host.locator('#room-password').fill(SECRET)
            host.locator('#room-name').fill('Проверка '+access)
            host.locator('#submit').click()
            expect(host.locator('#status')).to_have_text('В сети')
            code=host.locator('#room-code').inner_text()
            assert len(code)==6
            if not BASELINE and mode=='sandbox':
                expect(host.locator('#sandbox-directory-status')).to_have_text(
                    'Скрыта · вход по коду' if access=='code' else 'В списке комнат')
                assert host.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
            visitor.bring_to_front()
            card=visitor.locator(f'button[data-room-code="{code}"]')
            if access=='code':
                assert all(row['code']!=code for row in v.request.get(origin+'/rooms').json()['rooms'])
                expect(card).to_have_count(0)
                visitor.locator('#room-directory-code').click()
                visitor.locator('#friend-code').fill(code)
                visitor.locator('#submit').click()
            else:
                expect(card).to_be_visible(timeout=11000)
                assert SECRET not in card.inner_text()
                card.click()
                if access=='password':
                    expect(visitor.locator('#room-password')).to_be_visible()
                    assert not visitor_orders
                    visitor.locator('#room-password').fill(SECRET)
                    visitor.locator('#submit').click()
            expect(visitor.locator('#status')).to_have_text('В сети')
            expect(visitor.locator('#room-code')).to_have_text(code)
            assert visitor_orders==['POST'],visitor_orders
            if not BASELINE:
                assert orders==['POST'],orders
                expect(visitor.locator('#room-listing-preview')).to_be_hidden()
            assert not any(errors),errors
            cases.append({'access':access,'listed':access!='code','joined':True})
        finally:
            h.close();v.close()
    return {'engine':browser.version,'width':width,'cases':cases}

if __name__=='__main__':
    child=subprocess.Popen(['node','--disable-warning=ExperimentalWarning','--input-type=module','-e',NODE],
                           cwd=ROOT,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    try:
        assert select.select([child.stdout],[],[],10)[0]
        origin='http://127.0.0.1:'+str(int(child.stdout.readline().strip()))
        with sync_playwright() as pw:
            results=[]
            engines=[('chromium',os.environ['CHROMIUM'],320),('webkit',os.environ['QA_WEBKIT'],390)]
            for engine,exe,width in engines[:1] if BASELINE else engines:
                with getattr(pw,engine).launch(executable_path=exe) as browser:
                    results.append(check(browser,origin,width))
            print(json.dumps(results),flush=True)
    finally:
        child.terminate();child.wait(8)
        assert child.returncode==0
