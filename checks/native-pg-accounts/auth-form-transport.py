"""Loopback browser acceptance for script-only account forms, using synthetic profiles."""
import json
import os
from pathlib import Path
import select
import subprocess
from playwright.sync_api import expect, sync_playwright

ROOT=Path(__file__).resolve().parents[2]
NODE="""import {makeUnifiedServer} from './server.mjs';
 const app=makeUnifiedServer({dbPath:':memory:'});
 app.listen(0,'127.0.0.1',()=>console.log(app.address().port));
 process.on('SIGTERM',async()=>{await app.stop();process.exit(0)});"""

def check(browser,origin,width,mode,label):
    mobile=width==390
    ctx=browser.new_context(viewport={'width':width,'height':844},
                            is_mobile=mobile,has_touch=mobile,java_script_enabled=mode!='disabled')
    def send(r):
        if not r.request.url.startswith(origin+'/') or (mode=='missing-module' and r.request.url==origin+'/panel.js'):
            return r.abort()
        r.continue_()
    ctx.route('**/*',send)
    p=ctx.new_page()
    recent=[];errors=[]
    p.on('request',lambda r:recent.append((r.method,r.resource_type,r.url)))
    p.on('pageerror',lambda e:errors.append(type(e).__name__))
    if mode=='disabled':
        reply=p.goto(origin+'/profile')
        assert "form-action 'none'" in reply.headers['content-security-policy']
        frame=p
        assert '<noscript>' in reply.text()
    else:
        p.goto(origin+'/')
        with p.expect_response(lambda r:r.url==origin+'/profile?embed=1') as loaded:
            p.locator('#shell-account-button').tap() if mobile else p.locator('#shell-account-button').click()
        assert "form-action 'none'" in loaded.value.headers['content-security-policy']
        frame=p.frame_locator('#shell-profile-frame')
    user=frame.locator('#auth input[name=username]')
    password=frame.locator('#auth input[name=password]')
    user.fill('FormFixture'+label)
    password.fill('local synthetic fixture')
    auth=frame.locator('#auth')
    expect(auth.locator('form')).to_have_attribute('method','dialog')
    if mode!='normal':
        count=len(recent)
        password.press('Enter')
        frame.get_by_role('button',name='Зарегистрироваться').click()
        p.wait_for_timeout(300)
        # Compare request metadata only; no form contents are retained.
        assert not any(m!='GET' or kind=='document' or '?' in url for m,kind,url in recent[count:])
        expect(auth).to_be_visible()
        assert '?' not in p.url
        assert not errors,errors
        ctx.close()
        return {'engine':browser.version,'width':width,'case':mode,'nativeNavigations':0,'nativeAccountRequests':0}
    count=len(recent)
    frame.get_by_role('button',name='Зарегистрироваться').click()
    expect(frame.locator('#status')).to_have_text('Аккаунт создан. Ты вошёл.')
    expect(frame.locator('#nick')).to_have_text('FormFixture'+label)
    frame.locator('#logout').click()
    expect(auth).to_be_visible()
    expect(password).to_have_value('')
    user.fill('FormFixture'+label)
    password.fill('local synthetic fixture')
    password.press('Enter')
    expect(frame.locator('#status')).to_have_text('Вход выполнен.')
    expect(frame.locator('#nick')).to_have_text('FormFixture'+label)
    posts=[url.removeprefix(origin) for m,_,url in recent[count:] if m=='POST']
    assert [url.rsplit('/',1)[1] for url in posts]==['register','logout','login'],[len(posts)]
    assert not any(kind=='document' for _,kind,_ in recent[count:])
    assert not errors,errors
    ctx.close()
    return {'engine':browser.version,'width':width,'case':mode,'registered':True,'logout':True,'loginWithEnter':True,
            'exactApiRequests':3,'nativeNavigations':0}

child=subprocess.Popen(['node','--disable-warning=ExperimentalWarning','--input-type=module','-e',NODE],
                      cwd=ROOT,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
try:
    assert select.select([child.stdout],[],[],10)[0]
    origin='http://127.0.0.1:'+str(int(child.stdout.readline().strip()))
    with sync_playwright() as pw:
        rows=[]
        for engine,width in [('chromium',390),('webkit',1280)]:
            opts={'executable_path':os.environ['CHROMIUM']} if engine=='chromium' else {}
            with getattr(pw,engine).launch(**opts) as browser:
                rows.extend(check(browser,origin,width,mode,engine) for mode in ('disabled','missing-module','normal'))
        print(json.dumps(rows),flush=True)
finally:
    child.terminate();child.wait(8)
    assert child.returncode==0
