"""A real controlled public-beta Quick bot and a real human pair."""
import json
import os
import select
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[2]
NODE="""import {makePublicBeta} from './deploy/public-beta.mjs';
 const app=makePublicBeta({secure:false,gameplayV2:true,quickBotFillMs:Number(process.env.QA_BOT_FILL),roundOptions:{seconds:2,countdown:1.75}});
 app.listen(0,'127.0.0.1',()=>console.log(app.address().port));
 process.once('SIGTERM',()=>void app.stop());"""
def start(delay):
    p=subprocess.Popen(['node','--disable-warning=ExperimentalWarning','--input-type=module','-e',NODE],
                       cwd=ROOT,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,env={**os.environ,'QA_BOT_FILL':str(delay)})
    assert select.select([p.stdout],[],[],10)[0],p.poll()
    return p,'http://127.0.0.1:'+str(int(p.stdout.readline().strip()))

def client(browser,origin,width):
    c=browser.new_context(viewport={'width':width,'height':844})
    c.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
    p=c.new_page()
    p.goto(origin)
    return c,p

def check(browser,botOrigin,humanOrigin,width):
    ca,solo=client(browser,botOrigin,width)
    cb,first=client(browser,humanOrigin,width)
    cc,second=client(browser,humanOrigin,width)
    try:
        solo.locator('#quick').click()
        expect(solo.locator('#status')).to_have_text('В сети')
        expect(solo.locator('#overlay-text')).to_contain_text('Соперник — бот')
        expect(solo.locator('#result-context')).to_contain_text('Быстрый матч с ботом')
        expect(solo.locator('#round-results')).to_contain_text('[бот]')
        expect(solo.locator('#result-reward-note')).to_contain_text('наград нет')
        solo.reload()
        expect(solo.locator('#result-context')).to_contain_text('Быстрый матч с ботом')
        first.bring_to_front();first.locator('#quick').click()
        expect(first.locator('#quick-wait')).to_be_visible()
        second.bring_to_front();second.locator('#quick').click()
        expect(second.locator('#overlay-text')).to_contain_text('Старт через')
        expect(second.locator('#overlay-text')).not_to_contain_text('бот')
        expect(second.locator('#result-context')).to_contain_text('Быстрый матч · 1 на 1')
        expect(second.locator('#round-results')).not_to_contain_text('[бот]')
        return dict(width=width,botCountdown=True,retainedBotFinal=True,humanPairUnchanged=True)
    finally:
        ca.close();cb.close();cc.close()

if __name__=='__main__':
    a,b=start(600),start(15000)
    try:
        with sync_playwright() as pw:
            results=[]
            for engine,exe,width in [('chromium',os.environ['CHROMIUM'],320),('webkit',os.environ['QA_WEBKIT'],390)]:
                with getattr(pw,engine).launch(executable_path=exe) as browser:
                    results.append(dict(engine=browser.version,**check(browser,a[1],b[1],width)))
            print(json.dumps(results),flush=True)
    finally:
        for p,_ in [a,b]:
            p.terminate();p.wait(8);assert p.returncode==0
