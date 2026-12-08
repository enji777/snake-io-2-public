"""Loopback: an unverified connection may not start or replay a round."""
import json
import os
from playwright.sync_api import expect, sync_playwright
from run import actor, app, join

def blocked_then_restored(page, phase, room):
    page.wait_for_function('phase=>qaControls.frame?.phase===phase',arg=phase)
    button=page.locator('#round-start')
    expect(button).to_be_enabled()
    before=page.evaluate('qaControls.count')
    page.evaluate("""()=>{Object.defineProperty(navigator,'onLine',{configurable:true,value:false});
        dispatchEvent(new Event('offline'));}""")
    expect(button).to_be_disabled(timeout=900)
    page.wait_for_function('n=>qaControls.count>n+3',arg=before)
    expect(button).to_be_disabled()
    immediate=page.evaluate("""()=>{delete navigator.onLine;dispatchEvent(new Event('online'));
        const b=document.querySelector('#round-start');
        b.dispatchEvent(new MouseEvent('click',{bubbles:true}));
        return b.disabled;}""")
    assert immediate
    expect(button).to_be_enabled()
    expect(page.locator('#room-code')).to_have_text(room)

def check(browser,origin,width):
    with actor(browser,origin,width) as (first,events),actor(browser,origin,1280) as (peer,peer_events):
        room=join(first,'RoundActionHost')
        join(peer,'RoundActionPeer',friend=room)
        blocked_then_restored(first,'waiting',room)
        assert events==['room']
        first.locator('#round-start').click()
        for p in (first,peer):
            expect(p.locator('#round-results')).to_be_visible(timeout=9000)
        final=first.locator('#round-results').text_content()
        blocked_then_restored(first,'finished',room)
        expect(first.locator('#round-results')).to_have_text(final)
        assert events==['room','start-round']
        first.locator('#round-start').click()
        peer.wait_for_function('()=>qaControls.frame?.phase==="active"')
        assert events==['room','start-round','start-round'] and peer_events==['room']
        return {'engine':browser.version,'view':width,'startAndReplayWaitForFreshFrame':True,
                'sameFinalWhileBlocked':True,'secondRoundOnlyOnExplicitClick':True,'sameRoom':True}

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,width in [('chromium',320),('webkit',768)]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app('keyboard-final-fixture.mjs') as origin:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
