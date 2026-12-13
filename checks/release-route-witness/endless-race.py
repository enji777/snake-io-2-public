"""Both join orders through the actual app, with deterministic local geometry."""
import json
import os
import re
import select
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[2]

def case(browser,origin,first):
    pages={}
    errors=[]
    try:
        for i,name in enumerate((first,'RaceFar' if first=='RaceNear' else 'RaceNear')):
            width=390 if name=='RaceNear' else 1280
            c=browser.new_context(viewport={'width':width,'height':844},has_touch=width<500)
            p=c.new_page();pages[name]=p
            p.on('pageerror',lambda e: errors.append(str(e)))
            p.goto(origin,wait_until='domcontentloaded')
            p.locator('#room-nickname').fill(name)
            if i==0:p.locator('#room-mode').select_option('sandbox')
            else:p.locator('#friend-code').fill(code)
            p.locator('#submit').click()
            expect(p.locator('#room-code')).to_have_text(re.compile(r'^[A-Z2-9]{6}$'))
            if i==0:code=p.locator('#room-code').inner_text()
            else:expect(p.locator('#room-code')).to_have_text(code)
            expect(p.locator('#status')).to_have_text('В сети')
        winner=pages['RaceNear'].locator('#gameplay-powers [data-power=speed]')
        loser=pages['RaceFar'].locator('#gameplay-powers [data-power=speed]')
        expect(winner).to_be_visible(timeout=5500)
        expect(loser).to_be_hidden()
        expect(winner).to_contain_text('1 с',timeout=4200)
        expect(loser).to_be_hidden()
        expect(winner).to_be_hidden(timeout=2500)
        assert not errors,errors
        return dict(first=first,closestWins=True,farDoesNotReceiveSpeed=True,expired=True)
    finally:
        for page in pages.values():page.context.close()

if __name__=='__main__':
    child=subprocess.Popen(['node',str(ROOT/'checks/release-route-witness/endless-race-fixture.mjs')],
                           cwd=ROOT,stdout=subprocess.PIPE,text=True)
    try:
        assert select.select([child.stdout],[],[],9)[0]
        origin='http://127.0.0.1:'+child.stdout.readline().strip()
        with sync_playwright() as pw:
            results=[]
            for name,key in [('chromium','CHROMIUM'),('webkit','QA_WEBKIT')]:
                args=['--no-sandbox','--no-proxy-server'] if name=='chromium' else []
                with getattr(pw,name).launch(executable_path=os.environ[key],args=args) as b:
                    results.append(dict(engine=b.version,cases=[case(b,origin,k) for k in ('RaceNear','RaceFar')]))
            print(json.dumps(results))
    finally:
        child.terminate();child.wait(8);assert child.returncode==0
