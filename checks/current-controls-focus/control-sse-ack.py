"""Loopback: delayed HTTP replies must not stall server-confirmed controls."""
import json
import os
import time

from playwright.sync_api import TimeoutError, sync_playwright
from run import actor, app, frame, join, press_record

def check(browser,origin,width):
    with actor(browser,origin,width) as (page,mutations):
        room=join(page,'DelayedInputReplies','sandbox')
        page.wait_for_function('()=>qaControls.frame?.self?.alive===true && qaControls.frame.self.ack>0')
        page.locator('#board').focus()
        path=origin+'/room/'+room+'/input'
        sent,replies=[],[]
        def record(request):
            if request.url==path:sent.append(press_record(request)['seq'])
        page.on('request',record)
        page.on('response',lambda r:replies.append(r.status) if r.url==path else None)
        first=frame(page)['self']['ack']
        t=time.monotonic()
        seq=first
        for n,key in enumerate(['ArrowUp','ArrowDown','ArrowUp','ArrowLeft','ArrowRight','ArrowDown'],1):
            page.keyboard.press(key)
            try:
                page.wait_for_function("previous=>qaControls.frame?.self?.ack>previous",arg=seq,timeout=600)
            except TimeoutError:
                raise AssertionError(f'Command {n} stalled: first ACK {first}, latest ACK {frame(page)["self"]["ack"]}, sent {sent}, replies {replies}') from None
            seq=frame(page)['self']['ack']
        elapsed=round((time.monotonic()-t)*1000)
        assert elapsed<1450 and seq==first+6
        assert sent==list(range(first+1,first+7)) and not replies and mutations==['room']
        return dict(engine=browser.version,width=width,serverAcknowledgedTurns=6,noHttpReplies=True,
                    elapsedMs=elapsed,noRetransmits=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,name,width in [('chromium','CHROMIUM',1280),('webkit','QA_WEBKIT',390)]:
            if name not in os.environ:continue
            with getattr(pw,kind).launch(executable_path=os.environ[name]) as browser,app('control-sse-ack-fixture.mjs') as origin:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows))
