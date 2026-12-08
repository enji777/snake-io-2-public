"""Actual loopback mouse–keyboard handoff; old key release never sends input."""
import json
import math
import os
from playwright.sync_api import sync_playwright
from run import accepted,actor,app,center,join,press_record

def wanted(angle):
    return lambda c:math.isclose(c['angle'],angle,abs_tol=1e-8)

def check(browser,origin,width):
    with actor(browser,origin,width) as (page,mutations):
        join(page,'SteeringSourceFixture','sandbox')
        page.wait_for_function('()=>qaControls.frame?.self?.alive===true')
        board=page.locator('#board')
        board.focus()
        accepted(page,lambda:page.keyboard.down('ArrowUp'),False,wanted(-math.pi/2))
        accepted(page,lambda:page.keyboard.down('ArrowRight'),False,wanted(-math.pi/4))
        page.evaluate("""()=>{window.trustedMouseTurn=false;document.getElementById('board').addEventListener('pointermove',e=>{if(e.isTrusted&&e.pointerType==='mouse')window.trustedMouseTurn=true;},{passive:true});}""")
        target=center(board,.17,.80)
        pointer=accepted(page,lambda:page.mouse.move(target['x'],target['y']),False,
              lambda c:all(abs(math.atan2(math.sin(c['angle']-a),math.cos(c['angle']-a)))>.17
                           for a in (-math.pi/4,-math.pi/2)))
        assert page.evaluate('window.trustedMouseTurn')
        issued=[]
        page.on('request',lambda r:issued.append(press_record(r)) if press_record(r) else None)
        page.keyboard.up('ArrowRight')
        page.wait_for_timeout(220)
        assert not issued and page.evaluate('qaControls.frame.self.ack')==pointer['seq'],'old key release took steering from pointer'
        returned=accepted(page,lambda:page.keyboard.down('ArrowRight'),False,wanted(-math.pi/4))
        release=accepted(page,lambda:page.keyboard.up('ArrowRight'),False,wanted(-math.pi/2))
        page.keyboard.up('ArrowUp')
        assert release['seq']>returned['seq']>pointer['seq'] and mutations==['room']
        return {'engine':browser.version,'width':width,'oldKeyReleaseNoRequest':True,'freshKeyWins':True,
                'sameSeat':True,'authoritativeAcks':5}

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,width in [('chromium',1366),('webkit',768)]:
            config={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**config) as browser,app() as origin:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows),flush=True)
