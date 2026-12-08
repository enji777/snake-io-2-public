"""Owned loopback: discovering a timed room during a host interruption."""
import json, os
from playwright.sync_api import expect, sync_playwright
from run import actor, app

baseline=os.getenv('QA_BASELINE')=='1'
def scenario(browser,origin):
    with actor(browser,origin,1280) as (host,hops),actor(browser,origin,390,True) as (peer,pops):
        host.locator('#room-nickname').fill('HostReconnectQA')
        host.locator('#room-name').fill('Маяк для двоих')
        host.locator('#room-access').select_option('open')
        host.locator('#submit').click()
        expect(host.locator('#status')).to_have_text('В сети')
        room=host.locator('#room-code').inner_text()
        host_id=host.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1')).id")
        peer.locator('#room-directory summary').tap()
        card=peer.locator(f'[data-room-code="{room}"]')
        expect(card).to_contain_text('Маяк для двоих')
        host.evaluate('window.qaControlsClosing=true')
        host.goto('about:blank')
        card.tap()
        expect(peer.locator('#status')).to_have_text('В сети')
        expect(peer.locator('#waiting-roster-list li')).to_have_count(2)
        expect(peer.locator('#round-start')).to_be_hidden()
        peer_id=peer.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1')).id")
        assert host_id!=peer_id
        cue=peer.locator('#room-host-connection')
        if baseline:
            expect(cue).to_have_count(0)
            expect(peer.locator('#overlay-text')).to_have_text('Ожидаем старта от хозяина комнаты')
            assert pops==['room'] and hops==['room']
            # actor fixture checks the instrumented current document on teardown.
            host.goto(origin+'/',wait_until='domcontentloaded')
            return {'engine':browser.version,'baselineGenericWaitWithHostGone':True}
        expect(cue).to_contain_text('Ждём переподключения')
        ready=peer.locator('#room-ready-toggle')
        ready.focus()
        host.goto(origin+'/',wait_until='domcontentloaded')
        expect(host.locator('#status')).to_have_text('В сети',timeout=4600)
        assert host.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1')).id")==host_id
        expect(cue).to_be_empty()
        expect(ready).to_be_focused()
        expect(peer.locator('#round-start')).to_be_hidden()
        host.evaluate('window.qaControlsClosing=true')
        host.goto('about:blank')
        expect(cue).to_contain_text('Ждём переподключения')
        expect(peer.locator('#round-start')).to_be_visible(timeout=7200)
        expect(cue).to_be_empty()
        expect(peer.locator('#waiting-roster-list li')).to_have_count(1)
        assert peer.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1')).id")==peer_id
        peer.locator('#round-start').tap()
        peer.wait_for_function('()=>qaControls.frame?.phase==="active"')
        assert pops==['room','start-round'] and hops==['room','resume'],(pops,hops)
        host.goto(origin+'/',wait_until='domcontentloaded')
        return {'engine':browser.version,'width':390,'joinDuringDisconnect':True,'sameHostSeatOnReturn':True,
                'focusPreserved':True,'leaseExpiryPromotesVisitor':True,'oneExplicitStart':True}

if __name__=='__main__':
    with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM')) as browser,app('host-reconnect-fixture.mjs') as origin:
        print(json.dumps(scenario(browser,origin)),flush=True)
