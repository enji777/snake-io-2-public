"""Real Chromium tests for the standalone synthetic operator intent prototype."""
import json
import os
from pathlib import Path
import select
import subprocess
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright,expect

HERE=Path(__file__).resolve().parent
A={'event':'fixture-a','generation':12}
B={'event':'fixture-b','generation':5}


def ui(context,cfg,role):
    page=context.new_page()
    page.goto(cfg['origin']+'/',wait_until='domcontentloaded')
    page.locator('#code').fill(cfg['codes'][role])
    page.get_by_role('button',name='Войти в макет').click()
    expect(page.locator('#workflow')).to_be_visible()
    expect(page.locator('#event')).to_be_focused()
    assert page.evaluate('() => document.documentElement.scrollWidth===document.documentElement.clientWidth')
    return page


def api(context,cfg,path,data=None,origin=True):
    args={'data':data,'headers':{'Origin':cfg['origin'] if origin is True else origin}} if data is not None else {}
    if origin is None and data is not None:args.pop('headers')
    return (context.request.post if data is not None else context.request.get)(cfg['origin']+path,**args)


def jury(browser,cfg):
    origin=cfg['origin']
    contexts=[]
    def new_context(width=1280):
        c=browser.new_context(
            ignore_https_errors=True,viewport={'width':width,'height':650},has_touch=width<400,is_mobile=width<400,
            service_workers='block')
        contexts.append(c);return c
    try:
        unauth,review,preview,confirmer,other=(new_context(w) for w in (1280,1280,1280,320,1280))
        pair='/fixture/acceptance?event=fixture-a&generation=12'
        assert api(unauth,cfg,pair).status==401
        assert api(unauth,cfg,'/fixture/session',{'code':cfg['codes']['confirm']},origin=None).status==403
        assert api(unauth,cfg,'/fixture/session',{'code':cfg['codes']['confirm']},origin='https://invalid.example').status==403
        reader=ui(review,cfg,'review')
        expect(reader.locator('#prepare')).not_to_be_visible()
        expect(reader.locator('#lookup')).to_be_visible()
        assert api(review,cfg,'/fixture/intent',A).status==403
        assert api(review,cfg,'/fixture/confirm',{**A,'nonce':'0'*64}).status==403
        assert api(review,cfg,pair).json()['state']=='unknown'
        initiator=ui(preview,cfg,'preview')
        expect(initiator.locator('#prepare')).not_to_be_visible()
        expect(initiator.locator('#lookup')).not_to_be_visible()
        permit=api(preview,cfg,'/fixture/intent',A)
        assert permit.status==201
        candidate={k:permit.json()[k] for k in ('event','generation','nonce')}
        assert api(preview,cfg,'/fixture/confirm',candidate).status==403
        assert api(preview,cfg,pair).status==403
        p=ui(confirmer,cfg,'confirm')
        expect(p.locator('#prepare')).to_be_visible()
        expect(p.locator('#lookup')).not_to_be_visible()
        assert api(confirmer,cfg,pair).status==403
        u=api(other,cfg,'/fixture/session',{'code':cfg['codes']['confirm']})
        assert u.status==200
        hdr=u.headers.get('set-cookie','')
        assert all(flag in hdr for flag in ('HttpOnly','Secure','SameSite=Strict'))
        # Stale/altered field and another authenticated session cannot consume a valid intent.
        private=api(confirmer,cfg,'/fixture/intent',A)
        assert private.status==201
        intent={k:private.json()[k] for k in ('event','generation','nonce')}
        for c,payload in ((other,intent),(confirmer,{**intent,'event':B['event']}),
                          (confirmer,{**intent,'generation':13}),(confirmer,candidate)):
            assert api(c,cfg,'/fixture/confirm',payload).status==409
        assert api(confirmer,cfg,'/fixture/confirm',intent,origin='https://invalid.example').status==403
        assert api(confirmer,cfg,'/fixture/confirm',intent,origin=None).status==403
        assert api(confirmer,cfg,'/fixture/intent',{**A,'generation':13}).status==409
        assert api(review,cfg,pair).json()['state']=='unknown'
        # Keyboard cancel and focus restoration are live UI behavior, not a model substitute.
        posts=[]
        p.on('request',lambda r:posts.append(urlparse(r.url).path) if r.method=='POST' else None)
        dialog=p.locator('#dialog')
        trigger=p.locator('#prepare')
        approval=p.locator('#approve')
        for cancel in (True,False):
            trigger.focus()
            p.keyboard.press('Enter')
            expect(dialog).to_be_visible()
            expect(p.locator('#cancel')).to_be_focused()
            assert dialog.bounding_box()['width']<=320
            if cancel:
                p.keyboard.press('Escape')
                expect(dialog).to_be_hidden()
                expect(trigger).to_be_focused()
                assert '/fixture/confirm' not in posts
        p.keyboard.press('Tab')
        expect(approval).to_be_focused()
        # Two submit events in the same browser turn hit the real async handler.
        p.locator('#confirm').evaluate("""form => {
         form.requestSubmit(form.querySelector('#approve'));
         form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));
        }""")
        expect(dialog).to_be_hidden()
        expect(p.locator('#outcome')).to_be_focused()
        expect(p.locator('#status')).to_contain_text('Действие подтверждено в макете')
        expect(trigger).to_be_disabled()
        assert posts.count('/fixture/confirm')==1
        # A distinct nonce for the same tuple cannot create a second result.
        assert api(confirmer,cfg,'/fixture/confirm',intent).json()['error']=='fixture_confirmation_exists'
        r=api(review,cfg,pair)
        assert r.status==200 and r.json()=={**A,'state':'accepted'}
        assert api(review,cfg,pair).json()==r.json()
        assert api(review,cfg,'/fixture/acceptance?event=fixture-a&generation=13').json()['state']=='unknown'
        assert api(review,cfg,pair,{}).status==404
        # Commit a synthetic acknowledgement once, but drop its response only
        # at the test browser. The independent reader must recover the result.
        picked=[]
        p.route('**/fixture/confirm',lambda route:(picked.append(route.fetch().status),route.abort('failed')))
        p.locator('#event').select_option('fixture-b:5')
        trigger.click()
        expect(dialog).to_be_visible()
        approval.click()
        expect(dialog).to_be_hidden()
        expect(p.locator('#status')).to_contain_text('Ответ потерян или недоступен')
        expect(trigger).to_be_disabled()
        p.wait_for_timeout(200)
        assert picked==[200] and posts.count('/fixture/confirm')==2
        reader.locator('#event').select_option('fixture-b:5')
        reader.locator('#lookup').focus()
        reader.keyboard.press('Enter')
        expect(reader.locator('#outcome')).to_be_focused()
        expect(reader.locator('#status')).to_contain_text('Найдено подтверждение выбранной записи')
        assert api(review,cfg,'/fixture/acceptance?event=fixture-b&generation=5').json()=={**B,'state':'accepted'}
        return {'viewports':[320,1280],'exactOrigin':True,'distinctScopes':True,'crossSessionAndTupleRejected':True,
          'cancelFocusAndNoConfirm':True,'oneConfirmationForDoubleSubmit':True,'lookupDoesNotCreateOrReplay':True,
          'responseLossReadBackUnderReaderAuthority':True,'realQueueChanges':0}
    finally:
        for c in contexts:c.close()


if __name__=='__main__':
    server=subprocess.Popen(['node',str(HERE/'serve.mjs'),'--owned-intent-ui-only'],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    try:
        assert select.select([server.stdout],[],[],10)[0],'fixture readiness'
        cfg=json.loads(server.stdout.readline())
        parsed=urlparse(cfg['origin'])
        assert parsed.scheme=='https' and parsed.hostname=='127.0.0.1' and parsed.port
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),headless=True,args=['--disable-dev-shm-usage'])
            print(json.dumps({'chromium':browser.version,**jury(browser,cfg)}))
            browser.close()
    finally:
        server.terminate()
        _,err=server.communicate(timeout=8)
        assert server.returncode==0 and not err,'local fixture did not stop cleanly'
