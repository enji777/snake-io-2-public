"""Exact client: trusted Chromium arrows + WASD alias normalization."""
import json
import math
import os
from playwright.sync_api import sync_playwright
from run import accepted,actor,app,join,press_record

def wanted(angle):
    return lambda cmd:math.isclose(cmd['angle'],angle,abs_tol=1e-8)

with sync_playwright() as pw:
    browser=pw.chromium.launch(headless=True,executable_path=os.environ.get('CHROMIUM'),
                              args=['--disable-dev-shm-usage','--no-proxy-server'])
    with app() as origin, actor(browser,origin,1366) as (page,mutations):
        join(page,'KeyboardAliasFixture','sandbox')
        page.wait_for_function('() => qaControls.frame?.self?.alive===true')
        page.locator('#board').focus()
        accepted(page,lambda:page.keyboard.down('ArrowUp'),False,wanted(-math.pi/2))
        right=accepted(page,lambda:page.keyboard.down('ArrowRight'),False,wanted(-math.pi/4))
        sent=[]
        page.on('request',lambda r:sent.append(press_record(r)) if press_record(r) else None)
        page.keyboard.down('d')
        page.wait_for_timeout(160)
        assert not sent and page.evaluate('qaControls.frame.self.ack')==right['seq']
        opposing=accepted(page,lambda:page.keyboard.down('a'),False,wanted(-math.pi/2))
        sent.clear()
        page.keyboard.up('ArrowRight')
        page.wait_for_timeout(160)
        assert not sent and page.evaluate('qaControls.frame.self.ack')==opposing['seq']
        accepted(page,lambda:page.keyboard.up('a'),False,wanted(-math.pi/4))
        accepted(page,lambda:page.keyboard.up('d'),False,wanted(-math.pi/2))
        page.keyboard.up('ArrowUp')
        assert mutations.count('room')==1 and not any(x in mutations for x in ('resume','leave'))
    print(json.dumps({'chromium':browser.version,'view':1366,'twoLayoutsSameDirection':True,
                      'oppositeDirectionsNeutralized':True,'existingAckPreservedForAliasDownUp':True,
                      'verifiedActualSseAcks':5}))
    browser.close()
