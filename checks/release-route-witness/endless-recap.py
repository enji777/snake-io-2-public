"""Two authoritative defeats in one local room, with no account or reward."""
import json
import os
import select
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[2]

def check(browser,origin,width,height):
    context=browser.new_context(viewport={'width':width,'height':height},has_touch=width<600)
    try:
        page=context.new_page()
        wallet=[];errors=[]
        page.on('request',lambda r:wallet.append(r.url) if r.method=='POST' and '/api/account/' in r.url else None)
        page.on('pageerror',lambda e: errors.append(str(e)))
        page.goto(origin)
        page.locator('#room-mode').select_option('sandbox')
        page.locator('#room-nickname').fill('RecapProbe')
        page.locator('#submit').click()
        expect(page.locator('#status')).to_have_text('В сети')
        recap=page.locator('#endless-recap')
        for i,(score,kills) in enumerate(((23,2),(8,1))):
            expect(page.locator('#overlay-text')).to_have_text('Столкновение со стеной',timeout=6500)
            expect(recap).to_be_visible()
            expect(page.locator('#endless-recap-score')).to_have_text(str(score))
            expect(page.locator('#endless-recap-kills')).to_have_text(str(kills))
            expect(page.locator('#endless-recap-best')).to_have_text('23')
            spot=recap.bounding_box()
            assert spot['x']>=-1 and spot['x']+spot['width']<=width+1,spot
            assert spot['y']>=-1 and spot['y']+spot['height']<=height+1,spot
            if i==0:
                with page.expect_response(lambda r:r.url.endswith('/respawn')) as admitted:
                    page.locator('#respawn').click()
                assert admitted.value.status==200
                expect(recap).to_be_hidden()
        assert not errors and not wallet,(errors,wallet)
        return dict(width=width,height=height,twoLives=True,bestRetained=True,accountWrites=False)
    finally:
        context.close()

if __name__=='__main__':
    child=subprocess.Popen(['node',str(ROOT/'checks/release-route-witness/endless-recap-fixture.mjs')],
                           cwd=ROOT,stdout=subprocess.PIPE,text=True)
    try:
        assert select.select([child.stdout],[],[],9)[0]
        origin='http://127.0.0.1:'+child.stdout.readline().strip()
        with sync_playwright() as pw:
            results=[]
            for name,key in [('chromium','CHROMIUM'),('webkit','QA_WEBKIT')]:
                args=['--no-sandbox','--no-proxy-server'] if name=='chromium' else []
                with getattr(pw,name).launch(executable_path=os.environ[key],args=args) as b:
                    results.append(dict(engine=b.version,cases=[check(b,origin,w,h) for w,h in ((320,568),(568,320),(1280,800))]))
            print(json.dumps(results))
    finally:
        child.terminate();child.wait(8);assert child.returncode==0
