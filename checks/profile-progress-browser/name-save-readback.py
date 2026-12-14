"""Loopback: uncertain name save is resolved by a read, not a second write."""
import json
import os
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright


def check(browser, origin, committed):
    with browser.new_context(viewport={'width': 390, 'height': 820}) as context:
        suffix=('C' if browser.browser_type.name=='chromium' else 'W')+str(int(committed))
        username='ReadbackPilot'+suffix
        old,new='Старое '+suffix,'Новое '+suffix
        assert context.request.post(origin+'/api/account/register', data={
            'username':username,'password':'disposable-readback-fixture',
        }).status==201
        page=context.new_page()
        page.goto(origin+'/progress',wait_until='domcontentloaded')
        nick, button, status=(page.locator(s) for s in ('#name','#name-save','#name-msg'))
        nick.fill(old)
        button.click()
        expect(status).to_have_text('Сохранено.')
        nick.fill(new)
        writes, reads = [], []
        def lost_reply(route):
            writes.append(route.request.method)
            if committed:
                response=route.fetch(max_redirects=0)
                assert response.ok
            route.abort('internetdisconnected')
        page.route('**/api/account/display-name',lost_reply)
        page.on('request',lambda r: reads.append(r.method) if r.url.endswith('/api/account/progress') else None)
        button.click()
        expect(page.locator('#progress-retry')).to_be_visible()
        expect(page.locator('#content')).to_be_hidden()
        page.evaluate("window.dispatchEvent(new Event('online'))")
        expect(nick).to_have_value(new)
        expect(nick).to_be_visible()
        expected=new if committed else old
        expect(status).to_have_text('Сохранённое имя: «'+expected+'».'+
            ('' if committed else ' Черновик остался в поле.'),timeout=1800)
        assert writes==['POST'] and reads==['GET'], (writes,reads)
        return {'engine':browser.version,'storedNameConfirmed':True,
                'lostReplyAfterCommit':committed,'draftKept':True,'writes':len(writes),'reads':len(reads)}


if __name__=='__main__':
    root=Path(__file__).resolve().parents[2]
    fixture="""import {makeUnifiedServer} from './server.mjs';
      const s=makeUnifiedServer({dbPath:process.argv[1]});
      s.listen(0,'127.0.0.1',()=>console.log(s.address().port));"""
    with TemporaryDirectory() as work,sync_playwright() as pw:
        proc=subprocess.Popen(['node','--input-type=module','-e',fixture,str(Path(work)/'test.sqlite')],cwd=root,text=True,stdout=subprocess.PIPE)
        try:
            origin='http://127.0.0.1:'+str(int(proc.stdout.readline()))
            rows=[]
            for engine in os.getenv('QA_ENGINES','chromium,webkit').split(','):
                executable=os.environ.get(engine.upper())
                config={'executable_path':executable} if executable else {}
                with getattr(pw,engine).launch(**config) as browser:
                    rows.extend(check(browser,origin,committed) for committed in (True,False))
            print(json.dumps(rows,ensure_ascii=False),flush=True)
        finally:
            proc.terminate();proc.wait(timeout=5)
