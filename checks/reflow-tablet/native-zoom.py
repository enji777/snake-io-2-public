"""QA-16/17: real browser page zoom, not narrower viewport or CSS zoom."""
import json
import os
from pathlib import Path
import re
import select
import subprocess
import sys
from tempfile import TemporaryDirectory
from urllib.parse import urlparse
from playwright.sync_api import expect, sync_playwright

HERE=Path(__file__).resolve().parent
PORTABLE_FIXTURE=HERE.parent/'current-controls-focus'/'fixture.mjs'
assert sys.argv[1:] in ([],['--layout-only']), 'only --layout-only is accepted'
LAYOUT_ONLY=sys.argv[1:]==['--layout-only']

ZOOM_JS=r"""async ({origin, factor})=>{
 if (!/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(origin)) throw Error('fixture required');
 const owned=(await chrome.tabs.query({url:'http://127.0.0.1/*'}))
   .filter(t=>t.url===origin+'/');
 if (owned.length!==1) throw Error('one fixture tab required');
 const tab=owned[0];
 await chrome.tabs.setZoomSettings(tab.id,{mode:'automatic',scope:'per-tab'});
 await chrome.tabs.setZoom(tab.id,factor);
 const result=await chrome.tabs.getZoom(tab.id);
 if (Math.abs(result-factor)>1e-6) throw Error('wrong native zoom factor');
 return result;
}"""

def viewport(page):
    return page.evaluate('''() => ({inner:innerWidth,outer:outerWidth,innerH:innerHeight,
       dpr:devicePixelRatio,visual:visualViewport.scale,client:document.documentElement.clientWidth,
       scroll:document.documentElement.scrollWidth})''')

def no_overflow(root):
    assert root.locator('html').evaluate('e=>e.scrollWidth<=e.clientWidth+1')

def inside(locator):
    assert locator.evaluate('''el=>{
      const r=el.getBoundingClientRect(),d=el.ownerDocument,w=d.defaultView;
      return r.width>0&&r.height>0&&r.left>=-1&&r.top>=-1&&
        r.right<=d.documentElement.clientWidth+1&&r.bottom<=w.innerHeight+1;
    }''')

def post(page,origin,path,locator,expected=200):
    with page.expect_response(lambda r:r.url==origin+path and r.request.method=='POST') as sent:
        locator.click()
    assert sent.value.status==expected,sent.value.status
    return sent.value.json()

with TemporaryDirectory(prefix='snake-native-zoom-') as base:
    base=Path(base)
    ext=base/'zoom-extension';ext.mkdir()
    (ext/'manifest.json').write_text(json.dumps({'manifest_version':3,'name':'Disposable local Snake zoom check',
        'version':'1.0','background':{'service_worker':'worker.js'},
        'host_permissions':['http://127.0.0.1/*']}))
    (ext/'worker.js').write_text("chrome.runtime.onInstalled.addListener(()=>{});")
    proc=subprocess.Popen(['node',str(PORTABLE_FIXTURE)],stdin=subprocess.DEVNULL,
                           stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    try:
        assert select.select([proc.stdout],[],[],9)[0]
        origin=json.loads(proc.stdout.readline())['origin']
        assert re.fullmatch(r'http://127\.0\.0\.1:[1-9][0-9]{0,4}',origin)
        with sync_playwright() as pw:
            browser=None
            if LAYOUT_ONLY:
                browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),headless=True,
                    args=['--no-proxy-server','--disable-dev-shm-usage'])
                ctx=browser.new_context(viewport={'width':683,'height':406},service_workers='block')
            else:
                ctx=pw.chromium.launch_persistent_context(str(base/'profile'),channel='chromium',
                    executable_path=os.environ.get('CHROMIUM_FULL'),headless=True,no_viewport=True,
                    ignore_default_args=['--disable-extensions'],
                    args=[f'--disable-extensions-except={ext}',f'--load-extension={ext}',
                          '--window-size=1366,900','--no-proxy-server','--disable-dev-shm-usage',
                          '--disable-background-networking','--disable-crash-reporter',
                          '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
            try:
                worker=None
                if LAYOUT_ONLY:
                    page=ctx.new_page()
                else:
                    worker=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker',timeout=8000)
                    assert worker.url.startswith('chrome-extension://') and worker.url.endswith('/worker.js')
                    page=ctx.pages[0]
                errors=[];paths=[]
                page.on('pageerror',lambda _:errors.append(1))
                page.on('request',lambda r:paths.append(urlparse(r.url).path) if r.method=='POST' else None)
                ctx.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
                page.goto(origin+'/',wait_until='domcontentloaded')
                before=None
                if worker is not None:
                    assert worker.evaluate(ZOOM_JS,{'origin':origin,'factor':1})==1
                    before=viewport(page)
                    assert worker.evaluate(ZOOM_JS,{'origin':origin,'factor':2})==2
                    page.wait_for_function('before => devicePixelRatio===2*before.dpr && innerWidth<before.inner*.6',arg=before)
                    after=viewport(page)
                    assert after['outer']==before['outer'] and after['visual']==before['visual']==1
                    assert abs(after['inner']*2-before['inner'])<=2
                    assert abs(after['innerH']*2-before['innerH'])<=2
                else:
                    after=viewport(page)
                    assert after['inner']==683 and after['innerH']==406 and after['visual']==1
                no_overflow(page)
                summary=page.locator('#join-lesson summary')
                summary.focus();page.keyboard.press('Enter')
                expect(page.locator('.lobby-rules')).to_be_visible();no_overflow(page)
                page.keyboard.press('Enter');expect(page.locator('.lobby-rules')).to_be_hidden()
                profile_button=page.locator('#shell-account-button')
                profile_button.focus();page.keyboard.press('Enter')
                shell=page.locator('#shell-profile')
                expect(shell).to_be_visible();inside(shell)
                pro=page.frame_locator('#shell-profile-frame')
                no_overflow(pro)
                pro.locator('#auth input[name=username]').fill('NativeZoomPlayer')
                pro.locator('#auth input[name=password]').fill('disposable-zoom-fixture-597')
                post(page,origin,'/api/account/register',pro.locator('#auth button[value=register]'),201)
                expect(pro.locator('#balance')).to_have_text('Игровые монеты: 100')
                no_overflow(pro)
                pro.get_by_role('link',name='Облики').click()
                expect(pro.locator('#shop-title')).to_be_focused()
                mint=pro.locator('button[data-item-id=mint]')
                mint.click()
                confirm=pro.locator('#shop-confirm')
                expect(confirm).to_be_visible();inside(confirm)
                cancel=pro.locator('#shop-cancel');expect(cancel).to_be_focused()
                cancel.click();expect(mint).to_be_focused()
                assert paths.count('/api/account/buy')==0
                mint.click();post(page,origin,'/api/account/buy',pro.locator('#shop-accept'))
                expect(pro.locator('#balance')).to_have_text('Игровые монеты: 40')
                post(page,origin,'/api/account/equip',mint)
                expect(pro.locator('#equipped')).to_contain_text('Мята')
                page.locator('[data-shell-close=shell-profile]').click()
                expect(profile_button).to_be_focused()
                expect(page.locator('#shell-skin')).to_have_text('Облик: Мята')
                page.locator('#room-mode').select_option('timed')
                joined=post(page,origin,'/room',page.locator('#submit'),201)
                expect(page.locator('#status')).to_have_text('В сети')
                assert paths.count('/room')==1
                expect(page.locator('#boost')).to_be_visible();inside(page.locator('#boost'))
                no_overflow(page)
                post(page,origin,'/room/'+joined['room']+'/start-round',page.locator('#round-start'))
                expect(page.locator('#round-results li')).to_have_count(1,timeout=25000)
                final=page.locator('#open-final-reward-profile')
                expect(final).to_be_visible();no_overflow(page)
                final.focus();page.keyboard.press('Enter')
                expect(shell).to_be_visible();inside(shell);no_overflow(pro)
                expect(pro.locator('#history-title')).to_be_focused()
                expect(pro.locator('#matches li')).to_have_count(1,timeout=10000)
                expect(pro.locator('#balance')).to_have_text('Игровые монеты: 50')
                page.locator('[data-shell-close=shell-profile]').click()
                expect(final).to_be_focused()
                end=viewport(page)
                assert end['dpr']==after['dpr'] and end['visual']==1 and end['scroll']<=end['inner']+1
                assert not errors and paths.count('/api/account/buy')==1 and paths.count('/api/account/equip')==1
                print(json.dumps({'browser':ctx.browser.version if ctx.browser else page.evaluate('navigator.userAgent'),
                     'nativeZoom':not LAYOUT_ONLY,'before':before,'testGeometry':after,'result':end,
                     'keyboardHelp':True,'purchaseCancel':True,'singlePurchaseAndEquip':True,
                     'focusReturned':True,'oneMatchReward':True}))
            finally:
                ctx.close()
                if browser is not None:browser.close()
    finally:
        if proc.poll() is None:proc.terminate()
        _,err=proc.communicate(timeout=9)
        assert proc.returncode==0,err
