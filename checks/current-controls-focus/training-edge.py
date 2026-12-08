"""Loopback browsers: edge warning appears in reward-free training and nowhere else."""
import json
import os
import select
import subprocess
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from run import actor,join

HERE=Path(__file__).resolve().parent

def scenario(browser,origin,width,mode):
    with actor(browser,origin,width) as (p,mutations):
        join(p,'EdgeFixture',mode)
        p.locator('#round-start').click()
        p.wait_for_function('()=>qaControls.frame?.phase==="active"&&qaControls.frame.self?.x>=860',timeout=6500)
        edge=p.locator('#training-edge-warning')
        q=p.locator('.arena')
        if mode=='training':
            expect(edge).to_be_visible(timeout=1600)
            expect(edge).to_have_text('Граница рядом: справа')
            assert edge.evaluate("el=>getComputedStyle(el.parentElement).pointerEvents==='none'")
            assert q.evaluate("el=>getComputedStyle(el,'::after').borderRightWidth")== '4px'
            assert p.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
            expect(p.locator('#magnet-hud')).to_have_count(0)
            expect(p.locator('#body-shield-hud')).to_have_count(0)
        else:
            expect(edge).to_have_count(0)
        p.wait_for_function('()=>qaControls.frame?.self?.alive===false',timeout=4800)
        expect(edge).to_be_hidden()
        assert mutations==['room','start-round']
        return {'engine':browser.version,'width':width,'mode':mode,'warnedBeforeWall':mode=='training',
                'clearedAfterDefeat':True,'sameSeat':True,'noWideBonuses':True}

if __name__=='__main__':
    with subprocess.Popen(['node',str(HERE/'training-edge-fixture.mjs')],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True) as server:
        try:
            assert select.select([server.stdout],[],[],9)[0]
            origin=json.loads(server.stdout.readline())['origin']
            with sync_playwright() as pw:
                rows=[]
                for name,width in [('chromium',390),('webkit',768)]:
                    config={'executable_path':os.environ.get('CHROMIUM')} if name=='chromium' else {}
                    with getattr(pw,name).launch(**config) as browser:
                        for mode in ('training','timed'):rows.append(scenario(browser,origin,width,mode))
                print(json.dumps(rows),flush=True)
        finally:
            server.terminate()
            server.wait(8)
            assert server.returncode==0
