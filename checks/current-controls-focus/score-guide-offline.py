"""Loopback: hide provisional rank advice as soon as the connection is unconfirmed."""
import json
import os

from playwright.sync_api import expect, sync_playwright
from run import actor, app, frame, join, safe_heading


with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app() as origin:
    with actor(browser,origin,320) as (first,events),actor(browser,origin,1280) as (second,peer_events):
        room=join(first,'ScoreCueOwner')
        join(second,'ScoreCuePeer',friend=room)
        ready=second.locator('#room-ready-toggle')
        ready.click()
        expect(ready).to_have_attribute('aria-pressed','true')
        first.locator('#round-start').click()
        for page in (first,second):
            page.wait_for_function('()=>qaControls.frame?.phase==="active"&&qaControls.frame.self?.alive')
            safe_heading(page)
        scores=first.locator('#scores')
        cue=scores.locator('.score-chase')
        expect(cue).to_be_visible(timeout=2000)
        scores.focus()
        peer_tick=frame(second)['tick']
        observed=first.evaluate("""() => {
          Object.defineProperty(navigator,'onLine',{configurable:true,value:false});
          dispatchEvent(new Event('offline'));
          const list=document.querySelector('#scores'), cue=list.querySelector('.score-chase');
          return {cueVisible:!!cue?.getClientRects().length,rows:list.children.length,
                  focusKept:document.activeElement===list};
        }""")
        assert observed=={'cueVisible':False,'rows':2,'focusKept':True},observed
        second.wait_for_function('t=>qaControls.frame.tick>t+3',arg=peer_tick)
        expect(cue).to_be_hidden()
        first.evaluate("""() => {delete navigator.onLine;dispatchEvent(new Event('online'));}""")
        expect(first.locator('#status')).to_have_text('В сети')
        expect(cue).to_be_visible()
        expect(scores).to_be_focused()
        assert events==['room','start-round'] and peer_events==['room']
        print(json.dumps({'cueHiddenImmediately':True,'scoreRowsAndFocusKept':True,
                          'freshFrameRestoredHint':True,'sameSeat':True,'otherClientAdvanced':True}),flush=True)
