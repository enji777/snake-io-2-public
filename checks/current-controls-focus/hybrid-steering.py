"""Loopback hybrid input: steering touch keeps ownership until release."""
import json
import math
import os

from playwright.sync_api import sync_playwright
from run import accepted, actor, app, center, join, press_record

with sync_playwright() as pw, pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser, app() as origin:
    with actor(browser, origin, 390, touch=True) as (page, mutations):
        join(page, 'HybridFixture', 'sandbox', touch=True)
        page.wait_for_function('()=>qaControls.frame?.self?.alive===true')
        board = page.locator('#board')
        p1 = center(board,.20,.25)
        p2 = center(board,.25,.74)
        mouse = center(board,.80,.72)
        cdp = page.context.new_cdp_session(page)
        page.evaluate("""() => {
            window.hybridEvents = [];
            for (const type of ['pointermove','pointerdown','pointerup','pointercancel','lostpointercapture']) {
                document.getElementById('board').addEventListener(type, e => {
                    if (e.isTrusted) window.hybridEvents.push([type,e.pointerType,e.pointerId]);
                });
            }
        }""")
        def touch(kind, p=None):
            cdp.send('Input.dispatchTouchEvent', {'type':kind, 'touchPoints': [dict(p,id=1)] if p else []})
        def moving_from(a):
            return lambda c: abs(math.atan2(math.sin(c['angle']-a),math.cos(c['angle']-a)))>.17
        accepted(page, lambda: touch('touchStart',p1), False)
        touch_ack = accepted(page, lambda: touch('touchMove',p2), False)
        cmds = []
        page.on('request',lambda r: cmds.append(press_record(r)) if press_record(r) else None)
        page.mouse.move(mouse['x'],mouse['y'])
        page.wait_for_function("hybridEvents.some(e=>e[0]==='pointermove' && e[1]==='mouse')")
        page.wait_for_timeout(220)
        events = page.evaluate('hybridEvents')
        assert not any(e[0] in ('pointercancel','lostpointercapture','pointerup') and e[1]=='touch' for e in events), events
        assert not cmds, (events,cmds)
        touch('touchEnd')
        page.wait_for_function("hybridEvents.some(e=>e[0]==='pointerup' && e[1]==='touch')")
        handoff = accepted(page, lambda:page.mouse.move(mouse['x']-8, mouse['y']),False,moving_from(touch_ack['angle']))
        assert handoff['seq']>touch_ack['seq'] and mutations==['room']
        print(json.dumps({'chromium':browser.version,'width':390,'trustedEvents':events,'touchAck':touch_ack['seq'],'mouseAckAfterLift':handoff['seq']}))
