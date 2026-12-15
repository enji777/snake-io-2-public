"""Loopback: restore focused nickname and selection only after same-account read."""
import json
import os
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright


def check(browser, origin, width, changed=False, move=False):
    with browser.new_context(viewport={'width': width, 'height': 820}) as context:
        a = 'FocusPilot' + str(width) + str(int(changed)) + str(int(move))
        b = 'New' + a
        credentials = {'username': a, 'password': 'disposable-focus-fixture'}
        assert context.request.post(origin+'/api/account/register', data=credentials).status == 201
        page = context.new_page()
        page.goto(origin+'/progress', wait_until='domcontentloaded')
        nick = page.locator('#name')
        nick.fill('Космическая змея')
        nick.evaluate("e=>e.setSelectionRange(2,7,'backward')")
        expect(nick).to_be_focused()

        page.evaluate("""() => {
          Object.defineProperty(document,'hidden',{configurable:true,value:true});
          document.dispatchEvent(new Event('visibilitychange'));
        }""")
        expect(page.locator('#content')).to_be_hidden()
        expect(nick).not_to_be_focused()
        if changed:
            assert context.request.post(origin+'/api/account/register', data={**credentials,'username':b}).status == 201
        if move:
            page.locator('#progress-title').focus()
        writes=[]
        page.on('request',lambda r:writes.append(r.url) if r.method=='POST' else None)
        page.evaluate("""() => {
          delete document.hidden;
          document.dispatchEvent(new Event('visibilitychange'));
        }""")
        if changed:
            expect(page.locator('#progress-reopen')).to_be_visible()
            expect(page.locator('#content')).to_be_hidden()
            expect(nick).to_have_value('')
            expect(nick).not_to_be_focused()
        else:
            expect(nick).to_have_value('Космическая змея')
            expect(nick).to_be_visible()
            if move:
                expect(page.locator('#progress-title')).to_be_focused()
            else:
                expect(nick).to_be_focused(timeout=1800)
                assert nick.evaluate('e=>[e.selectionStart,e.selectionEnd,e.selectionDirection]') == [2,7,'backward']
        assert not writes
        return {'engine':browser.version,'width':width,'accountChanged':changed,
                'differentFocusKept':move,'originalSelectionRestored':not (changed or move)}


if __name__ == '__main__':
    root=Path(__file__).resolve().parents[2]
    fixture="""import {makeUnifiedServer} from './server.mjs';
      const s=makeUnifiedServer({dbPath:process.argv[1]});
      s.listen(0,'127.0.0.1',()=>console.log(s.address().port));"""
    with TemporaryDirectory() as tmp,sync_playwright() as pw:
        proc=subprocess.Popen(['node','--input-type=module','-e',fixture,str(Path(tmp)/'test.sqlite')],cwd=root,text=True,stdout=subprocess.PIPE)
        try:
            origin='http://127.0.0.1:'+str(int(proc.stdout.readline()))
            rows=[]
            for engine,width in [('chromium',390),('webkit',1280)]:
                if engine not in os.getenv('QA_ENGINES','chromium,webkit').split(','):
                    continue
                executable=os.environ.get(engine.upper())
                config={'executable_path':executable} if executable else {}
                with getattr(pw,engine).launch(**config) as browser:
                    rows.extend(check(browser,origin,width,changed,move) for changed,move in [(False,False),(True,False),(False,True)])
            print(json.dumps(rows,ensure_ascii=False),flush=True)
        finally:
            proc.terminate();proc.wait(timeout=5)
