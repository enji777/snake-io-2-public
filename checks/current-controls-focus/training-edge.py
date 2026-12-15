"""Loopback browsers: edge warning appears in training and free arena with no aid in timed play."""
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
        p.evaluate("""() => {
          window.wallImpactStrokes=0;
          window.spawnShieldStrokes=0;
          const original=CanvasRenderingContext2D.prototype.stroke;
          CanvasRenderingContext2D.prototype.stroke=function(...args){
            if(this.canvas.id==='board'&&this.strokeStyle==='#ffad42')window.wallImpactStrokes++;
            if(this.canvas.id==='board'&&this.strokeStyle==='#7af7e7')window.spawnShieldStrokes++;
            return original.apply(this,args);
          };
        }""")
        join(p,'EdgeFixture',mode)
        if mode!='sandbox':
            p.locator('#round-start').click()
        phase='null' if mode=='sandbox' else '"active"'
        p.wait_for_function(f'()=>qaControls.frame?.phase==={phase}&&qaControls.frame.self?.x>=860',timeout=6500)
        edge=p.locator('#training-edge-warning')
        q=p.locator('.arena')
        if mode in ('training','sandbox'):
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
        if mode=='sandbox':
            p.wait_for_function('()=>wallImpactStrokes>0&&spawnShieldStrokes>0',timeout=1500)
            stopped=p.evaluate('spawnShieldStrokes')
            p.evaluate('() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
            assert p.evaluate('spawnShieldStrokes')==stopped
        assert mutations==(['room'] if mode=='sandbox' else ['room','start-round'])
        return {'engine':browser.version,'width':width,'mode':mode,'warnedBeforeWall':mode!='timed',
                'clearedAfterDefeat':True,'sameSeat':True,'noWideBonuses':True}

if __name__=='__main__':
    with subprocess.Popen(['node',str(HERE/'training-edge-fixture.mjs')],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True) as server:
        try:
            assert select.select([server.stdout],[],[],9)[0]
            origin=json.loads(server.stdout.readline())['origin']
            with sync_playwright() as pw:
                rows=[]
                for name,width in [('chromium',390),('webkit',768)]:
                    if name not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
                    exe=os.environ.get('CHROMIUM' if name=='chromium' else 'QA_WEBKIT')
                    config={'executable_path':exe} if exe else {}
                    with getattr(pw,name).launch(**config) as browser:
                        for mode in ('sandbox','training','timed'):rows.append(scenario(browser,origin,width,mode))
                print(json.dumps(rows),flush=True)
        finally:
            server.terminate()
            server.wait(8)
            assert server.returncode==0
