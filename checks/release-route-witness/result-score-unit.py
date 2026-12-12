"""A real final and reopen keep the correct points label in V2 and stock."""
import json
import os
import select
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[2]
NODE="""import {makePublicBeta} from './deploy/public-beta.mjs';
 const app=makePublicBeta({secure:false,gameplayV2:process.env.QA_MODE==='beta',roundOptions:{seconds:1.75,countdown:.55}});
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
        field=page.locator('#room-mode')
        if not field.is_visible():page.locator('#arcade-room-jump').click()
        field.select_option('timed')
        page.locator('#submit').click()
        expect(page.locator('#status')).to_have_text('В сети')
        room=page.locator('#room-code').inner_text()
        expect(page.locator('#round-start')).to_be_enabled()
        page.locator('#round-start').click()
        expect(page.locator('#score-unit')).to_have_text('оч.' if enabled else 'еда')
        rows=page.locator('#round-results li strong')
        expect(rows).to_have_count(1)
        expect(rows).to_contain_text('оч.' if enabled else 'ед.')
        before=rows.inner_text()
        page.reload()
        expect(page.locator('#room-code')).to_have_text(room)
        expect(rows).to_have_text(before)
        assert not errors,errors
        return dict(width=width,beta=enabled,finalUnit=True,reopenSameScore=True)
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
