"""Loopback: explicitly retry just the requested history filter after a read failure."""
import json
import os
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright


def check(browser,origin,width):
    with browser.new_context(viewport={'width':width,'height':800}) as context:
        assert context.request.post(origin+'/api/account/register',data={
            'username':'History'+browser.browser_type.name,'password':'disposable-history-verify',
        }).status==201
        me=context.request.get(origin+'/api/account/me').json()
        page=context.new_page()
        history=[]
        invalid=False
        def read(route):
            arena=parse_qs(urlsplit(route.request.url).query)['arena'][0]
            assert route.request.method=='GET'
            history.append(arena)
            if history==['night','ice']:
                return route.fulfill(status=503,json={'error':'fixture_unavailable'})
            return route.fulfill(headers={'X-Snake-Account-Id':str(me['id'])},
                json={'nextCursor':None,'matches':[{'time':9876543210,'arena':arena,
                        'rank':1,'players':2,'score':9,'coins':None if invalid else 10}]})
        page.route('**/api/account/history?*',read)
        page.goto(origin+'/profile')
        name=page.locator('#history-arena')
        rows=page.locator('#matches')
        retry=page.locator('#history-filter-retry')
        name.select_option('night')
        expect(rows).to_contain_text('Ночной биом')
        first=rows.locator('li')
        first.evaluate('row=>window.confirmedHistoryRow=row')
        name.focus()
        name.select_option('ice')
        expect(retry).to_have_text('Повторить: Лёд')
        expect(retry).to_be_visible()
        expect(name).to_have_value('night')
        expect(name).to_be_focused()
        assert first.evaluate('row=>row===window.confirmedHistoryRow')
        assert history==['night','ice']
        retry.press('Enter')
        expect(rows).to_contain_text('Лёд')
        expect(name).to_have_value('ice')
        expect(retry).to_be_hidden()
        expect(name).to_be_focused()
        assert history==['night','ice','ice']
        invalid=True
        name.select_option('night')
        expect(retry).to_have_text('Повторить: Ночной биом')
        expect(rows).to_contain_text('Лёд')
        expect(rows).not_to_contain_text('Ночной биом')
        expect(name).to_have_value('ice')
        assert history==['night','ice','ice','night']
        return {'engine':browser.version,'width':width,'confirmedRowsSurvived':True,
                'explicitRetry':True,'focusRestored':True,'partialHistoryRejected':True}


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
            for engine,width in [('chromium',320),('webkit',390)]:
                executable=os.environ.get(engine.upper())
                config={'executable_path':executable} if executable else {}
                with getattr(pw,engine).launch(**config) as browser:
                    rows.append(check(browser,origin,width))
            print(json.dumps(rows,ensure_ascii=False),flush=True)
        finally:
            proc.terminate();proc.wait(timeout=5)
