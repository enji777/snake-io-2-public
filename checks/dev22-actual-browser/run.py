"""Disposable Chromium/HTTPS/PostgreSQL test; never talks to a hosted app."""
import json
import os
from pathlib import Path
import select
import subprocess
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright,expect

HERE=Path(__file__).resolve().parent
A={'matchId':'fixture-game-review-01','generation':1}
B={'matchId':'fixture-game-review-02','generation':1}
proc=subprocess.Popen(['node',str(HERE/'serve.mjs'),'--owned-native-intent-browser'],
                      stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
try:
    if not select.select([proc.stdout],[],[],18)[0]:
        raise RuntimeError('fixture never became ready')
    cfg=json.loads(proc.stdout.readline()); u=urlparse(cfg['origin'])
    assert u.scheme=='https' and u.hostname=='127.0.0.1' and u.port and u.path==''
    origin=cfg['origin']
    with sync_playwright() as pw:
        browser=pw.chromium.launch(headless=True,executable_path=os.environ.get('CHROMIUM'),
                                   args=['--disable-dev-shm-usage'])
        def context(w):
            return browser.new_context(ignore_https_errors=True,viewport={'width':w,'height':650},
                                       is_mobile=w<400,has_touch=w<400,service_workers='block')
        def post(ctx,path,data,src=origin):
            return ctx.request.post(origin+path,data=data,headers={'Origin':src})
        def ui(ctx,kind):
            page=ctx.new_page();page.goto(origin+'/')
            page.locator('#code').fill(cfg['codes'][kind]);page.locator('#signin-button').click()
            expect(page.locator('#workflow')).to_be_visible()
            expect(page.locator('#event')).to_be_focused()
            assert page.evaluate('() => document.documentElement.scrollWidth===document.documentElement.clientWidth')
            cookies=ctx.cookies()
            assert len(cookies)==1 and cookies[0]['httpOnly'] and cookies[0]['secure'] and cookies[0]['sameSite']=='Strict'
            return page
        unauth,read,confirm,other=map(context,[1280,1280,320,390])
        assert post(unauth,'/fixture/intent',A).status==401
        assert post(unauth,'/fixture/session',{'code':cfg['codes']['confirm']},'null').status==403
        assert post(unauth,'/fixture/session',{'code':'0'*64}).status==401
        panel=ui(read,'review');expect(panel.locator('#prepare')).not_to_be_visible()
        assert post(read,'/fixture/intent',A).status==403
        page=ui(confirm,'confirm');other_page=ui(other,'confirm')
        with page.expect_response(lambda r:r.url==origin+'/fixture/intent') as p:
            page.locator('#prepare').click()
        cancelled={**A,'intent':p.value.json()['intent']}
        expect(page.locator('#dialog')).to_be_visible()
        expect(page.locator('#cancel')).to_be_focused()
        page.locator('#cancel').click()
        expect(page.locator('#prepare')).to_be_focused()
        assert post(confirm,'/fixture/confirm',{**cancelled,'confirmed':True}).status==403
        with page.expect_response(lambda r:r.url==origin+'/fixture/intent') as p:
            page.locator('#prepare').click()
        real={**A,'intent':p.value.json()['intent']}
        assert post(other,'/fixture/confirm',{**real,'confirmed':True}).status==403
        assert post(confirm,'/fixture/confirm',{**real,'generation':2,'confirmed':True}).status==403
        assert post(confirm,'/fixture/confirm',{**B,'intent':real['intent'],'confirmed':True}).status==403
        assert post(confirm,'/fixture/confirm',{**real,'confirmed':True},'null').status==403
        assert post(read,'/fixture/decision',real).status==403
        assert post(confirm,'/fixture/decision',real).json()['state']=='not_submitted'
        counts=[]
        page.on('request',lambda r:counts.append(r.url) if r.url==origin+'/fixture/confirm' else None)
        page.evaluate("""() => {
         const f=document.getElementById('confirm');
         for(let i=0;i<2;i++)f.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));
        }""")
        expect(page.locator('#status')).to_contain_text('Решение неизвестно')
        assert len(counts)==1
        expect(page.locator('#outcome')).to_be_focused()
        assert post(confirm,'/fixture/confirm',{**real,'confirmed':True}).json()['state']=='unknown'
        assert post(other,'/fixture/decision',real).status==403
        page.locator('#lookup').click()
        expect(page.locator('#status')).to_contain_text('Запись принята в очередь')
        assert post(confirm,'/fixture/confirm',{**real,'confirmed':True}).json()['state']=='queued'
        assert 'fixture-game-review' not in page.locator('#status').inner_text()
        assert len(counts)==1
        other_page.close()
        browser_version=browser.version
        browser.close()
    out,err=proc.communicate(input='end\n',timeout=10)
    assert proc.returncode==0,err
    result=json.loads(out)
    assert result=={'commands':1,'commits':1,'reads':1,'before':[100,100],'after':[110,100],
                   'matched':True,'again':None,'audit':1,'ledger':1,'otherBlocked':'invariant_review'},result
    print(json.dumps({'chromium':browser_version,'viewports':[1280,320,390],'cancelInert':True,
          'separateSessions':True,'singleRequestDespiteTwoSubmits':True,'trueReadback':True,**result}))
finally:
    if proc.poll() is None:
        proc.terminate()
        proc.communicate(timeout=10)
