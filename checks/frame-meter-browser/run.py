"""Owned Chromium frame meter flow. A headless count is not physical display refresh."""
import hashlib
import json
import os
from pathlib import Path
import re
import select
import subprocess
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[2]
PRIOR='e3088f9d376c92753e1b04083026687a0521545b8c0195344f593c71ef2b76aa'
cached=Path(os.environ['PRIOR_MOTION']).read_bytes()
assert hashlib.sha256(cached).hexdigest()==PRIOR
JS="""import {makeUnifiedServer} from './server.mjs';
 const app=makeUnifiedServer({dbPath:':memory:',roundOptions:{seconds:15,countdown:.3}});
 app.listen(0,'127.0.0.1',()=>console.log(app.address().port));
 process.once('SIGTERM',()=>void app.stop());"""
proc=subprocess.Popen(['node','--disable-warning=ExperimentalWarning','--input-type=module','-e',JS],cwd=ROOT,stdout=subprocess.PIPE,text=True)
try:
    if not select.select([proc.stdout],[],[],9)[0]:raise RuntimeError('fixture_not_ready')
    origin='http://127.0.0.1:'+str(int(proc.stdout.readline()))
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'))
        def owned_page(stale):
            page=browser.new_page(viewport={'width':1366,'height':768})
            errs=[]
            page.on('pageerror',lambda e:errs.append(type(e).__name__))
            def route(r):
                url=r.request.url
                if not url.startswith(origin+'/'):r.abort()
                elif stale and url==origin+'/motion.js':
                    r.fulfill(status=200,content_type='text/javascript',body=cached)
                else:r.continue_()
            page.route('**/*',route)
            page.goto(origin)
            return page,errs
        def enter_match(p):
            p.locator('#solo').click()
            expect(p.locator('#status')).to_contain_text('В сети')
            with p.expect_response(lambda r:r.url.endswith('/start-round')) as reply:
                p.locator('#round-start').click()
            assert reply.value.status==200
            expect(p.locator('#round-clock')).to_have_text(re.compile(r'^\d+:\d\d$'))
        page,errors=owned_page(False)
        enter_match(page)
        expect(page.locator('#fps')).to_have_text(re.compile(r'^[1-9][0-9]* FPS$'))
        sampled=page.locator('#fps').inner_text()
        page.locator('#leave').click()
        expect(page.locator('#lobby')).to_be_visible()
        assert page.locator('#fps').text_content()=='FPS …'
        page.locator('#solo').click()
        expect(page.locator('#game')).to_be_visible()
        assert page.locator('#fps').text_content()=='FPS …'
        assert not errors,errors
        page.close()
        page,errors=owned_page(True)
        enter_match(page)
        board=page.locator('#board')
        b=board.bounding_box()
        page.mouse.move(b['x']+b['width']*.75,b['y']+b['height']*.6)
        expect(page.locator('#fps')).to_have_text('FPS …')
        expect(page.locator('#status')).to_contain_text('В сети')
        assert not errors,errors
        page.close()
        print(json.dumps({'chromium':browser.version,'observedHeadlessCounter':sampled,'oldNumberClearsOnLeaveAndNewRoom':True,'exactStaleMotionAssetDoesNotBreakPlay':True,'scope':'disposable local browser; no device refresh measurement'}))
        browser.close()
finally:
    proc.terminate();assert proc.wait(timeout=8)==0
