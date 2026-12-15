"""Real crowded join, refused spawn, and manual recovery through two browsers."""
import json
import os
import re
import select
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[2]

def check(browser,origin):
    contexts=[browser.new_context(viewport={'width':w,'height':844},has_touch=w<500) for w in (1280,390)]
    try:
        h,g=(c.new_page() for c in contexts); errors=[]
        for p in (h,g):
            p.on('pageerror',lambda e: errors.append(str(e)))
            p.goto(origin,wait_until='domcontentloaded')
        h.locator('#room-mode').select_option('sandbox')
        h.locator('#submit').click()
        expect(h.locator('#room-code')).to_have_text(re.compile(r'^[A-Z2-9]{6}$'))
        room=h.locator('#room-code').inner_text()
        respawns=[]
        g.on('request',lambda r:respawns.append(r.method) if r.url.endswith('/respawn') else None)
        with g.expect_response(lambda r:r.url==origin+'/room' and r.request.method=='POST') as joined:
            g.locator('#friend-code').fill(room)
            g.locator('#submit').click()
        assert joined.value.status==201
        expect(g.locator('#room-code')).to_have_text(room)
        expect(g.locator('#status')).to_have_text('В сети')
        expect(g.locator('#overlay-text')).to_contain_text('Нет свободного места для появления')
        with g.expect_response(lambda r:r.url.endswith('/respawn')) as refused:
            g.locator('#respawn').click()
        assert refused.value.status==409 and refused.value.json()['error']=='no_spawn'
        cue=g.locator('#respawn-cue')
        expect(cue).to_have_text('Пока нет безопасного места. Подожди немного и попробуй снова.')
        expect(g.locator('#respawn')).to_have_accessible_description(cue.inner_text())
        expect(h.locator('#status')).to_have_text('В сети')
        expect(g.locator('#overlay-text')).to_contain_text('Нет свободного места')
        g.wait_for_timeout(3400)
        assert respawns==['POST'],respawns
        expect(g.locator('#overlay-text')).to_contain_text('Нет свободного места')
        with g.expect_response(lambda r:r.url.endswith('/respawn')) as accepted:
            g.locator('#respawn').click()
        assert accepted.value.status==200,accepted.value.status
        expect(g.locator('#overlay')).to_be_hidden()
        expect(cue).to_be_hidden()
        expect(g.locator('#status')).to_have_text('В сети')
        expect(g.locator('#room-code')).to_have_text(room)
        assert not errors and respawns==['POST','POST'],(errors,respawns)
        return dict(engine=browser.version,width=390,admission=201,respawns=[409,200],sameRoom=True,tailOnly=os.getenv('QA_TAIL_ONLY')=='1')
    finally:
        for c in contexts:c.close()

if __name__=='__main__':
    child=subprocess.Popen(['node',str(ROOT/'checks/release-route-witness/endless-spawn-fixture.mjs')],
                           cwd=ROOT,stdout=subprocess.PIPE,text=True)
    try:
        assert select.select([child.stdout],[],[],9)[0]
        origin='http://127.0.0.1:'+child.stdout.readline().strip()
        with sync_playwright() as pw:
            results=[]
            for name,key in [('chromium','CHROMIUM'),('webkit','QA_WEBKIT')]:
                args=['--no-sandbox','--no-proxy-server'] if name=='chromium' else []
                with getattr(pw,name).launch(executable_path=os.environ[key],args=args) as b:
                    results.append(check(b,origin))
            print(json.dumps(results))
    finally:
        child.terminate();child.wait(8);assert child.returncode==0
