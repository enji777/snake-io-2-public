"""Check that the unmodified public-beta server and browser agree about mode help."""
import json
import os
import select
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[2]
NODE="""import {makePublicBeta} from './deploy/public-beta.mjs';
 const app=makePublicBeta({secure:false,gameplayV2:process.env.QA_MODE==='beta',quickBotFillMs:process.env.QA_MODE==='beta'?15000:0});
 app.listen(0,'127.0.0.1',()=>console.log(app.address().port));
 process.once('SIGTERM',()=>void app.stop());"""
def start(mode):
    p=subprocess.Popen(['node','--disable-warning=ExperimentalWarning','--input-type=module','-e',NODE],
                       cwd=ROOT,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,env={**os.environ,'QA_MODE':mode})
    assert select.select([p.stdout],[],[],10)[0],p.poll()
    return p,'http://127.0.0.1:'+str(int(p.stdout.readline().strip()))

def check(browser,origin,width,enabled):
    context=browser.new_context(viewport={'width':width,'height':844},has_touch=width<500,is_mobile=width<500)
    try:
        context.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
        page=context.new_page()
        errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
        page.goto(origin)
        page.locator('#arcade-help-link').click()
        help=page.locator('#join-lesson')
        expect(help).to_be_visible()
        expect(help).to_contain_text('Бесконечная арена' if enabled else 'Свободная арена')
        for line in ['На мини-карте: магнит','15 с, может добавиться бот']:
            if enabled:expect(help).to_contain_text(line)
            else:expect(help).not_to_contain_text(line)
        expect(help).to_contain_text('выше итоговый счёт')
        if not page.locator('#room-mode').is_visible():page.locator('#arcade-room-jump').click()
        page.locator('#room-mode').select_option('sandbox')
        page.locator('#submit').click()
        expect(page.locator('#status')).to_have_text('В сети')
        expect(page.locator('#score-unit')).to_have_text('оч.' if enabled else 'еда')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        assert not errors,errors
        return dict(width=width,beta=enabled,help=True,scoreUnit=True)
    finally:
        context.close()

if __name__=='__main__':
    a,b=start('beta'),start('legacy')
    try:
        with sync_playwright() as pw:
            results=[]
            for engine,exe,width in [('chromium',os.environ['CHROMIUM'],320),('webkit',os.environ['QA_WEBKIT'],390)]:
                with getattr(pw,engine).launch(executable_path=exe) as browser:
                    cases=[check(browser,origin,width,enabled) for origin,enabled in [(a[1],True),(b[1],False)]]
                    results.append(dict(engine=browser.version,cases=cases))
            print(json.dumps(results),flush=True)
    finally:
        for p,_ in [a,b]:
            p.terminate();p.wait(8);assert p.returncode==0
