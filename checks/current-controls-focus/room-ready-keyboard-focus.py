"""Keyboard readiness keeps focus and only one in-flight update."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app,join

def check(browser,root):
    with actor(browser,root,1280) as (host,_),actor(browser,root,390) as (peer,events):
        room=join(host,'KeyboardHost')
        join(peer,'KeyboardPeer',friend=room)
        roster=host.locator('#waiting-roster-list li').filter(has_text='KeyboardPeer').locator('.waiting-roster-ready')
        ready=peer.locator('#room-ready-toggle')
        hold=[];requested=[]
        peer.on('request',lambda r:requested.append(r.post_data_json['ready']) if r.url.endswith('/ready') and r.method=='POST' else None)
        peer.route('**/ready',lambda r:hold.append(r))
        expect(ready).to_be_enabled()
        ready.focus()
        peer.keyboard.press('Enter')
        peer.wait_for_function("() => document.querySelector('#room-ready-toggle').matches(':disabled,[aria-disabled=true]')")
        assert requested==[True]
        expect(ready).to_be_focused(timeout=650)
        peer.keyboard.press('Enter')
        peer.keyboard.press('Space')
        assert requested==[True] and len(hold)==1
        expect(roster).to_have_text('Не готов')
        hold.pop().continue_()
        expect(ready).to_have_attribute('aria-pressed','true')
        expect(ready).to_be_enabled()
        expect(ready).to_be_focused()
        expect(roster).to_have_text('Готов')
        # No focus() before toggling back: real keyboard reuses the control.
        peer.keyboard.press('Enter')
        peer.wait_for_function("() => document.querySelector('#room-ready-toggle').matches(':disabled,[aria-disabled=true]')")
        assert requested==[True,False] and len(hold)==1
        hold.pop().continue_()
        expect(ready).to_have_attribute('aria-pressed','false')
        expect(ready).to_be_focused()
        expect(roster).to_have_text('Не готов')
        assert events==['room']
        return dict(engine=browser.version,focusDuringWait=True,focusAfterBothAcks=True,noDuplicatePosts=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind in os.getenv('QA_ENGINES','chromium,webkit').split(','):
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app() as root:
                rows.append(check(browser,root))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
