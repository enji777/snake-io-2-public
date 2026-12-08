"""Loopback match with browser-engine offline mode; not a physical device or WAN."""
import json
import os
from playwright.sync_api import expect, sync_playwright
from run import actor, app, join

def check(browser,origin,width):
    with actor(browser,origin,width) as (first,events), actor(browser,origin,768) as (peer,peer_events):
        room=join(first,'OfflineIndicator')
        join(peer,'UnaffectedPeer',friend=room)
        first.locator('#round-start').click()
        first.wait_for_function('()=>qaControls.frame?.phase==="active"')
        peer.wait_for_function('()=>qaControls.frame?.phase==="active"')
        status=first.locator('#status')
        expect(status).to_have_text('В сети')
        previous=peer.locator('#round-clock').inner_text()
        first.context.set_offline(True)
        expect(status).to_have_text('Устройство без интернета',timeout=2000)
        expect(first.locator('#round-clock')).to_have_text('—')
        expect(first.locator('#round-clock')).to_have_attribute('aria-label','Время недоступно без связи')
        assert first.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'offline label overflowed viewport'
        expect(peer.locator('#round-clock')).not_to_have_text(previous,timeout=3000)
        first.context.set_offline(False)
        expect(status).to_have_text('В сети',timeout=6000)
        expect(first.locator('#round-clock')).to_have_attribute('aria-label','Оставшееся время')
        expect(first.locator('#round-clock')).not_to_have_text('—')
        expect(first.locator('#room-code')).to_have_text(room)
        assert events.count('room')==peer_events.count('room')==1
        assert 'leave' not in events
        first.wait_for_function('()=>qaControls.frame?.phase==="active"')
        return {'engine':browser.version,'width':width,'nativeBrowserOfflineSetting':True,
                'sameRoomNoNewAdmission':True,'peerTimerContinued':True}

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,width in [('chromium',320),('chromium',390),('webkit',768)]:
            config={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**config) as browser,app() as origin:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
