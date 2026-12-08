"""Actual game shell and two exact local generation switches, no live traffic."""
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import urllib.error
import urllib.request
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'checks/current-controls-focus'))
from run import actor,app,frame,join

HERE=Path(__file__).resolve().parent
def read(url):
    try:
        response=urllib.request.urlopen(url,timeout=4)
    except urllib.error.HTTPError as error:
        response=error
    with response:
        return response.status,response.headers['content-type'],response.read()

with tempfile.TemporaryDirectory(prefix='snake-pinned-stock-') as name:
    variant=Path(name)/'variant'
    shutil.copytree(ROOT,variant,ignore=shutil.ignore_patterns('.git','node_modules','data','__pycache__'))
    renderer=variant/'online/stock-ui-bundle.mjs'
    markup=renderer.read_text()
    expected='Если игра не загрузилась, '
    assert markup.count(expected)==1
    renderer.write_text(markup.replace(expected,'Если игра не загрузилась (QA), '))
    assert (ROOT/'online/public/index.html').read_bytes()==(variant/'online/public/index.html').read_bytes()
    assert all(f.read_bytes()==(variant/'online/public'/f.name).read_bytes() for f in (ROOT/'online/public').glob('*.js'))
    assert all(f.read_bytes()==(variant/'online/public'/f.name).read_bytes() for f in (ROOT/'online/public').glob('*.css'))
    fixture=HERE/'stock-fixture.mjs'
    with app(fixture,'unified') as origin,app(variant/'checks/ui-bundle/stock-fixture.mjs','unified') as other,app(fixture,'standalone') as guest:
        before,after=read(origin+'/')[2],read(other+'/')[2]
        import re
        path=lambda html:re.search(rb'/_snake-ui/[a-f0-9]{32}/bundle-start.js',html).group()
        assert before!=after and path(before)!=path(after),'render-only change must get a new generation'
        with sync_playwright() as pw:
            results=[]
            for kind,width in [('chromium',320),('webkit',768)]:
                config={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
                with getattr(pw,kind).launch(**config) as browser:
                    with actor(browser,origin,width) as (peer,peer_events):
                        expect(peer.locator('#bundle-load-notice')).to_be_hidden()
                        expect(peer.locator('#shell-account-button')).to_be_visible()
                        peer_room=join(peer,'PinnedExistingPeer','sandbox')
                        for direction,a,b,member in [('forward',other,origin,'motion.js'),
                                                     ('rollback',origin,other,'bundle-start.js')]:
                            with actor(browser,origin,width) as (page,events):
                                # Wait for the actor's original pinned import graph before diverting requests.
                                expect(page.locator('#bundle-load-notice')).to_be_hidden()
                                assert not page.locator('main').evaluate('e=>e.inert')
                                bit={'switched':False,'reload':False}; rejected=[]
                                def route_handler(route):
                                    r=route.request;path=urlsplit(r.url).path
                                    if r.method!='GET' or not r.url.startswith(origin+'/'):return route.fallback()
                                    if path=='/':
                                        endpoint=b if bit['reload'] else a
                                    elif path.startswith('/_snake-ui/'):
                                        if not bit['reload'] and path.endswith('/'+member):bit['switched']=True
                                        endpoint=b if bit['switched'] or bit['reload'] else a
                                    else:return route.fallback()
                                    status,mime,data=read(endpoint+path)
                                    if status==404:rejected.append(path)
                                    route.fulfill(status=status,body=data,content_type=mime)
                                page.route('**/*',route_handler)
                                old_tick=frame(peer)['tick']
                                # The notice starts visible before the asynchronous
                                # pinned imports. First wait for the real failed member.
                                with page.expect_response(lambda r:r.status==404 and r.url.startswith(origin+'/_snake-ui/') and r.url.endswith('/'+member)):
                                    page.reload(wait_until='load')
                                expect(page.locator('#bundle-load-notice')).to_be_visible()
                                assert page.locator('main').evaluate('e=>e.inert')
                                assert bit['switched'] and any(p.endswith('/'+member) for p in rejected)
                                assert events==[] and page.evaluate("sessionStorage.getItem('snake.resume.v1')")==None
                                bit['reload']=True
                                with page.expect_navigation(wait_until='domcontentloaded'):
                                    page.get_by_role('link',name='обнови страницу').click()
                                expect(page.locator('#bundle-load-notice')).to_be_hidden()
                                assert events==[]
                                join(page,'PinnedRecover','sandbox')
                                peer.wait_for_function('t=>qaControls.frame?.tick>t+4',arg=old_tick)
                                expect(peer.locator('#room-code')).to_have_text(peer_room)
                                assert events==['room']
                        assert peer_events==['room']
                    with browser.new_page(viewport={'width':width,'height':650}) as standalone:
                        standalone.goto(guest+'/')
                        expect(standalone.locator('#bundle-load-notice')).to_be_hidden()
                        assert not standalone.locator('main').evaluate('e=>e.inert')
                        standalone.locator('#quick').click()
                        expect(standalone.locator('#status')).to_have_text('В сети')
                    results.append({'engine':browser.version,'width':width,'supportedStockShell':True,
                                    'supportedStandalone':True,'exactWrongGenerationRejectedBothWays':True,
                                    'explicitReloadNoImplicitAdmission':True,'activePeerContinued':True,'renderOnlyChangeInvalidatesGeneration':True})
            print(json.dumps(results))
