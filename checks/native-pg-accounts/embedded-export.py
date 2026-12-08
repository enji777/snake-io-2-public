"""Owner-only export inside the game, signed loopback TLS and disposable PostgreSQL."""
import json
import os
from pathlib import Path
from playwright.sync_api import Error, expect, sync_playwright
from run import local_fixture

ORIGINAL='local synthetic owner phrase'
PEER='local synthetic peer phrase'
TARGET='/api/account/export'

def check(browser,width):
    mobile=width==390
    with local_fixture('enabled') as (cfg,audit):
        origin=cfg['origin']
        errors=[]
        def page():
            ctx=browser.new_context(viewport={'width':width,'height':844},has_touch=mobile,is_mobile=mobile,
                                    accept_downloads=True,ignore_https_errors=True)
            ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
            p=ctx.new_page()
            p.on('pageerror',lambda e: errors.append(type(e).__name__))
            p.on('console',lambda m: errors.append('blob-frame-policy') if m.type=='error' and 'blob:' in m.text and 'frame-src' in m.text else None)
            p.goto(origin+'/',wait_until='domcontentloaded')
            p.locator('#code').fill(cfg['accessCode'])
            p.get_by_role('button',name='Войти в игру').click()
            expect(p.locator('#lobby')).to_be_visible(timeout=9000)
            return p
        def open_profile(p):
            p.locator('#shell-account-button').click()
            f=p.frame_locator('#shell-profile-frame')
            expect(f.locator('body')).to_be_visible()
            return f
        def register(p,name,password):
            f=open_profile(p)
            f.locator('#auth input[name=username]').fill(name)
            f.locator('#auth input[name=password]').fill(password)
            f.locator('#auth button[value=register]').click()
            expect(f.locator('#nick')).to_have_text(name)
            return f
        def fill(f,password):
            f.locator('#account-export input').fill(password)
        def click(f):
            f.locator('#account-export button').click()

        first,second=page(),page()
        a=register(first,'EmbeddedExportOwner',ORIGINAL)
        b=register(second,'EmbeddedExportPeer',PEER)
        for p,f,name,password,other in [(first,a,'EmbeddedExportOwner',ORIGINAL,'EmbeddedExportPeer'),
                                        (second,b,'EmbeddedExportPeer',PEER,'EmbeddedExportOwner')]:
            fill(f,password)
            with p.expect_download(timeout=10000) as accepted:
                click(f)
            file=accepted.value
            assert file.suggested_filename=='snake-account-export-v1.json'
            raw=Path(file.path()).read_bytes()
            assert 0<len(raw)<=32768 and all(x.encode() not in raw for x in (ORIGINAL,PEER,other,cfg['accessCode']))
            doc=json.loads(raw)
            assert doc['profile']=={'name':name,'balance':100,'equipped':None}
            assert doc['inventory']==[] and doc['settledMatchHistory']['rows']==[]
            file.delete()

        held=[];downloads=[]
        first.on('download',lambda _:downloads.append(True))
        def hold(route):
            response=route.fetch(max_redirects=0)
            assert response.status==200
            held.append((route,response))
        first.route(origin+TARGET,hold,times=1)
        fill(a,ORIGINAL);click(a)
        for _ in range(25):
            if held:break
            first.wait_for_timeout(100)
        assert len(held)==1
        expect(a.locator('#account-export-status')).to_have_text('Готовлю файл…')
        first.locator('[data-shell-close="shell-profile"]').click()
        expect(first.locator('#shell-profile-frame[src]')).to_have_count(0)
        route,res=held[0]
        try:route.fulfill(response=res)
        except Error as e:
            assert any(word in str(e).lower() for word in ('closed','already','invalid interception','cancel')),type(e).__name__
        first.wait_for_timeout(350)
        assert not downloads
        a=open_profile(first)
        expect(a.locator('#nick')).to_have_text('EmbeddedExportOwner')
        expect(a.locator('#account-export input')).to_have_value('')
        expect(a.locator('#account-export button')).to_be_enabled()
        assert not errors,errors
        first.context.close();second.context.close()
    assert audit=={'balances':[100,100],'epochs':[0,0],'used':0,'unused':0,'ledger':0,'finals':0},audit
    return {'version':browser.version,'width':width,'ownerOnlyDownloads':2,'canceledAfterClose':True,
            'frameReloadClearsPassword':True,'walletsUnchanged':True,'pageOrPolicyErrors':0}

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,width in [('chromium',390),('webkit',1280)]:
            config={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**config) as browser:
                rows.append(check(browser,width))
        print(json.dumps(rows),flush=True)
