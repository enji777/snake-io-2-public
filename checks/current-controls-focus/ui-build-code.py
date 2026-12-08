"""Actual browsers distinguish two otherwise identical UI asset versions."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import select
import shutil
import subprocess
import tempfile
from playwright.sync_api import sync_playwright,expect

ROOT=Path(__file__).resolve().parents[2]

@contextmanager
def local(root):
    expr="""import {makeUnifiedServer} from './server.mjs';
 const app=makeUnifiedServer({dbPath:':memory:'});
 process.once('SIGTERM',()=>void app.stop());
 app.listen(0,'127.0.0.1',()=>console.log(app.address().port));"""
    proc=subprocess.Popen(['node','--input-type=module','-e',expr],cwd=root,
                           stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    try:
        assert select.select([proc.stdout],[],[],8)[0]
        port=int(proc.stdout.readline())
        yield f'http://127.0.0.1:{port}'
    finally:
        if proc.poll() is None:proc.terminate()
        _,err=proc.communicate(timeout=10)
        assert proc.returncode==0,err

def inspect(browser,origin,width):
    # The identifier is server-rendered, and opening settings is native HTML.
    with browser.new_context(viewport={'width':width,'height':650},java_script_enabled=False) as ctx:
        ctx.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
        page=ctx.new_page()
        def checked_code():
            page.locator('.game-options summary').click()
            info=page.locator('#lobby-build-code')
            expect(info).to_be_visible()
            expect(info).to_have_text(re.compile(r'^Код интерфейса: [a-f0-9]{12}$'))
            inner=info.locator('code')
            assert inner.evaluate("e=>e.getBoundingClientRect().right<=innerWidth+1")
            return inner.inner_text()
        assert page.goto(origin+'/',wait_until='domcontentloaded').ok
        first=checked_code()
        page.reload(wait_until='domcontentloaded')
        assert checked_code()==first
        return first

if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='snake-ui-code-local-') as name:
        changed=Path(name)/'variant'
        shutil.copytree(ROOT,changed,ignore=shutil.ignore_patterns('node_modules','__pycache__','.git','data'))
        css=changed/'online/public/style.css'
        css.write_bytes(css.read_bytes()+b'\n/* local fixture: independent asset change */\n')
        rows=[]
        with local(ROOT) as origin,local(changed) as variant,sync_playwright() as pw:
            for kind,width in [('chromium',320),('webkit',1280)]:
                opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
                with getattr(pw,kind).launch(**opts) as browser:
                    a,b=inspect(browser,origin,width),inspect(browser,variant,width)
                    assert a!=b
                    rows.append({'engine':browser.version,'width':width,'stableAcrossReload':True,
                                 'changedForCssOnly':True,'worksWithoutJavaScript':True,'sampleCode':a})
        print(json.dumps(rows,ensure_ascii=False),flush=True)
