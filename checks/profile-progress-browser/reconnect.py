from pathlib import Path
import os, subprocess, sys
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect
root=Path(__file__).resolve().parents[2]
live=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else None
with TemporaryDirectory() as td, sync_playwright() as pw:
    fixture="import {makeUnifiedServer} from './server.mjs';const s=makeUnifiedServer({dbPath:process.argv[1]});s.listen(0,'127.0.0.1',()=>console.log(s.address().port));"
    proc=subprocess.Popen(['node','--input-type=module','-e',fixture,str(Path(td)/'test.sqlite')],cwd=root,text=True,stdout=subprocess.PIPE)
    try:
        origin='http://127.0.0.1:'+str(int(proc.stdout.readline()))
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'), args=['--no-sandbox'])
        cases=[('/','/api/account/me','shell.js','#shell-account-status','#shell-player',2),
               ('/progress','/api/account/progress','progress.js','#progress-retry','#content',1),
               ('/leaderboard','/api/account/leaderboard','leaderboard.js','#leaderboard-retry','#status',1)]
        for old,width in [(True,390),(False,390),(False,1280)]:
            if old and live is None: continue
            for i,(path,api,js,retry,ready,faults) in enumerate(cases):
                c=browser.new_context(viewport={'width':width,'height':800},has_touch=width<500,is_mobile=width<500)
                nick=f'NetFixture{int(old)}{width}{i}'
                res=c.request.post(origin+'/api/account/register',data={'username':nick,'password':'disposable-local-test-246'})
                assert res.status==201,res.status
                p=c.new_page()
                if old:
                    p.route('**/'+js,lambda route:route.fulfill(path=live/'unified'/js,content_type='text/javascript'))
                seq=[]
                def me(route):
                    seq.append(route.request.method)
                    if len(seq)<=faults: route.abort('internetdisconnected')
                    else: route.continue_()
                p.route(lambda u:u.split('?')[0]==origin+api,me)
                p.goto(origin+path,wait_until='load')
                if i==0: expect(p.locator(retry)).to_have_text('Профиль временно недоступен.',timeout=10000)
                else: expect(p.locator(retry)).to_be_visible(timeout=10000)
                assert len(seq)==faults,seq
                p.evaluate("window.dispatchEvent(new Event('online')); window.dispatchEvent(new Event('online'))" if i else "window.dispatchEvent(new Event('online'))")
                if old:
                    p.wait_for_timeout(200)
                    assert len(seq)==faults,seq
                elif i==0:
                    expect(p.locator(ready)).to_have_text(nick)
                    expect(p.locator('#shell-balance')).to_be_visible()
                elif i==1:
                    expect(p.locator(ready)).to_be_visible()
                    expect(p.locator(retry)).to_be_hidden()
                else:
                    expect(p.locator(retry)).to_be_hidden()
                    expect(p.get_by_text('Для этого периода и арены пока нет результатов.',exact=False)).to_be_visible()
                assert seq==['GET']*(faults+int(not old)),seq
                print('baseline' if old else 'candidate',width,path,len(seq),flush=True)
                c.close()
        browser.close()
    finally:
        proc.terminate();proc.wait(timeout=5)
