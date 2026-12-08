"""Loopback Chromium: two independent boost keys, with one server release."""
import json
import os

from playwright.sync_api import expect, sync_playwright
from run import accepted, actor, app, join, press_record

def check(browser, origin):
    with actor(browser, origin, 1280) as (page, mutations):
        join(page, 'HeldBoostFixture', 'sandbox')
        board, boost, leave = (page.locator(s) for s in ('#board', '#boost', '#leave'))
        expect(boost).to_be_enabled()
        page.evaluate("""() => {
          window.trustedBoostKeys=[];
          for (const type of ['keydown','keyup']) addEventListener(type, e=>{
            if(e.isTrusted&&['Enter','Space'].includes(e.code)) trustedBoostKeys.push([e.type,e.code]);
          });
        }""")
        sent=[]
        page.on('request',lambda r:sent.append(press_record(r)) if press_record(r) else None)
        for first, last in [('Space','Enter'), ('Enter','Space')]:
            boost.focus()
            start=len(sent)
            on=accepted(page,lambda:page.keyboard.down(first),True)
            page.keyboard.down(last)
            page.keyboard.up(first)
            assert boost.get_attribute('aria-pressed')=='true', 'first release incorrectly ended the other hold'
            # Allow the coalescing interval to expire: no extra input is due.
            page.wait_for_timeout(120)
            assert len(sent)==start+1, sent[start:]
            off=accepted(page,lambda:page.keyboard.up(last),False)
            assert off['seq']>on['seq'] and len(sent)==start+2
        boost.focus()
        accepted(page,lambda:page.keyboard.down('Space'),True)
        page.keyboard.down('Enter')
        accepted(page,leave.focus,False)
        start=len(sent)
        page.keyboard.up('Space')
        page.keyboard.up('Enter')
        page.wait_for_timeout(120)
        assert len(sent)==start and mutations==['room']
        boost.focus()
        accepted(page,lambda:page.keyboard.down('Enter'),True)
        accepted(page,lambda:page.keyboard.up('Enter'),False)
        assert len(page.evaluate('trustedBoostKeys'))==14
        assert board.is_visible()
        return dict(engine=browser.version,width=1280,bothOrders=True,lastReleaseAcknowledged=True,
                    nativeFocusClearsBoth=True,freshPressAccepted=True,noExtraAdmission=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        with pw.chromium.launch(executable_path=os.environ['CHROMIUM'],
              args=['--no-proxy-server','--disable-dev-shm-usage']) as browser,app() as origin:
            print(json.dumps(check(browser,origin)),flush=True)
