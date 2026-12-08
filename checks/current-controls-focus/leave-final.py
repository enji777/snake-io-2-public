"""Close a no-longer-applicable leave prompt on a genuine server final."""
import json
import os
from playwright.sync_api import expect, sync_playwright
from run import actor, app, join, result_list, safe_heading

def check(browser,origin,width):
    with actor(browser,origin,width) as (first,events), actor(browser,origin,768) as (peer,peer_events):
        room=join(first,'FinalLeaveChoice')
        join(peer,'PeerAtSameFinal',friend=room)
        first.locator('#round-start').click()
        for p in (first,peer):
            p.wait_for_function('()=>qaControls.frame?.phase==="active"&&qaControls.frame.self?.alive')
            safe_heading(p)
        first.locator('#leave').click()
        expect(first.locator('#leave-confirm')).to_be_visible()
        for p in (first,peer):
            p.wait_for_function('()=>qaControls.frame?.phase==="finished"',timeout=8000)
        expect(first.locator('#leave-confirm')).to_be_hidden(timeout=500)
        expect(first.locator('#round-results')).to_be_visible()
        assert result_list(first)==result_list(peer)
        first.locator('#leave-accept').evaluate('e=>e.click()')
        assert events==['room','start-round'] and peer_events==['room']
        expect(first.locator('#room-code')).to_have_text(room)
        first.locator('#round-start').click()
        first.wait_for_function('()=>qaControls.frame?.phase==="active"')
        assert events==['room','start-round','start-round']
        return {'engine':browser.version,'width':width,'sameFinal':True,'staleConfirmInert':True,'nextRoundSameRoom':True}

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,width in [('chromium',390),('webkit',768)]:
            config={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**config) as browser,app('lobby-rules-fixture.mjs','unified') as origin:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
