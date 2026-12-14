"""Loopback ordinary match live score chips: no extra commands, stale cue or focus loss."""
import os
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from run import actor, app, frame, join, safe_heading

with sync_playwright() as pw, app() as origin:
    for engine,key,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
        with getattr(pw,engine).launch(executable_path=os.environ[key]) as browser:
            with actor(browser,origin,width,True) as (host,events),actor(browser,origin,1280) as (peer,peer_events):
                code=join(host,'HudHost')
                join(peer,'HudPeer',friend=code)
                for page in (host,peer):
                    expect(page.locator('#round-live-summary')).to_be_hidden()
                peer.locator('#room-ready-toggle').click()
                expect(peer.locator('#room-ready-toggle')).to_have_attribute('aria-pressed','true')
                expect(host.locator('#round-start-roster-note')).to_have_text('Подключены: 2 из 2.')
                with host.expect_response(lambda r:r.url.endswith('/start-round') and r.status==200,timeout=5000):
                    host.locator('#round-start').click()
                for page in (host,peer):
                    page.wait_for_function('()=>qaControls.frame?.phase==="active"&&qaControls.frame.self?.alive',timeout=6500)
                    safe_heading(page)
                    expect(page.locator('#round-live-summary')).to_be_visible(timeout=2200)
                    assert page.evaluate('document.documentElement.scrollWidth===innerWidth')
                    values=page.evaluate("""() => ({
                      score:document.querySelector('#round-live-score').textContent,
                      place:document.querySelector('#round-live-place').textContent,
                      row:document.querySelector('#scores .score-own').textContent,
                      clock:!!document.querySelector('#round-clock').getClientRects().length
                    })""")
                    assert 'Ты: '+values['score']+' · '+values['place'] in values['row'] and values['clock'],values
                if os.environ.get('QA_OUT'):
                    host.locator('#round-bar').screenshot(path=Path(os.environ['QA_OUT'])/f'{engine}-{width}.png')
                scores=host.locator('#scores')
                scores.focus()
                tick=frame(peer)['tick']
                observed=host.evaluate("""() => {
                  Object.defineProperty(navigator,'onLine',{configurable:true,value:false});
                  dispatchEvent(new Event('offline'));
                  return document.querySelector('#round-live-summary').hidden&&
                    document.querySelector('#scores')===document.activeElement;
                }""")
                assert observed
                peer.wait_for_function('n=>qaControls.frame.tick>n+3',arg=tick)
                host.evaluate("()=>{delete navigator.onLine;dispatchEvent(new Event('online'));}")
                expect(host.locator('#round-live-summary')).to_be_visible(timeout=6500)
                expect(scores).to_be_focused()
                assert events==['room','start-round'] and peer_events==['room']
                print(engine,width,'same score/rank, clock, offline disappearance, reacquired focus',flush=True)
