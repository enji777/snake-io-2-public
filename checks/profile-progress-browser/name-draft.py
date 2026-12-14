from pathlib import Path
import os, subprocess, sys
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect
root=Path(__file__).resolve().parents[2]
before=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else None
with TemporaryDirectory() as td, sync_playwright() as pw:
    fixture="import {makeUnifiedServer} from './server.mjs';const s=makeUnifiedServer({dbPath:process.argv[1]});s.listen(0,'127.0.0.1',()=>console.log(s.address().port));"
    proc=subprocess.Popen(['node','--input-type=module','-e',fixture,str(Path(td)/'test.sqlite')],cwd=root,text=True,stdout=subprocess.PIPE)
    try:
        origin='http://127.0.0.1:'+str(int(proc.stdout.readline()))
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'), args=['--no-sandbox'])
        for old,width,interrupt in [(True,390,False),(False,390,False),(False,1280,True)]:
            if old and before is None: continue
            c=browser.new_context(viewport={'width':width,'height':800},has_touch=width<500,is_mobile=width<500)
            nick=f'DraftFixture{int(old)}{width}'
            res=c.request.post(origin+'/api/account/register',data={'username':nick,'password':'disposable-local-test-246'})
            assert res.status==201,res.status
            p=c.new_page()
            if old:
                p.route('**/progress.js',lambda route:route.fulfill(path=before/'unified/progress.js',content_type='text/javascript'))
            writes=[]
            def daily(route):
                writes.append(route.request.method)
                if interrupt:
                    response=route.fetch();assert response.ok,response.status
                    route.abort('internetdisconnected')
                else: route.continue_()
            p.route('**/api/account/daily',daily)
            p.goto(origin+'/progress',wait_until='load')
            name=p.locator('#name')
            expect(name).to_be_visible()
            balance=int(p.locator('#balance').inner_text())
            draft=f'Pilot {width}'; name.fill('  '+draft+'  ')
            p.locator('#daily').click()
            if interrupt:
                expect(p.locator('#progress-retry')).to_be_visible()
                p.evaluate("window.dispatchEvent(new Event('online'))")
            expect(p.locator('#daily')).to_have_text('Получено')
            expect(p.locator('#balance')).to_have_text(str(balance+15))
            assert writes==['POST'],writes
            if old:
                assert name.input_value()!='  '+draft+'  '
            else:
                expect(name).to_have_value('  '+draft+'  ')
                p.locator('#name-save').click()
                expect(p.locator('#name-msg')).to_have_text('Сохранено.')
                expect(name).to_have_value(draft)
            print('baseline' if old else 'candidate',width,'uncertain-reward' if interrupt else 'confirmed-reward',flush=True)
            c.close()
        browser.close()
    finally:
        proc.terminate();proc.wait(timeout=5)
