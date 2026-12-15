"""Loopback only: a stalled client feed is not a browser offline event."""
import json
import os
from playwright.sync_api import expect, sync_playwright
from run import actor, app, frame, join, safe_heading

PAUSE_FEED = """() => {
 const fetchObserved=window.fetch;
 let gate,release;
 window.qaPauseFeed=()=>{gate=new Promise(resolve=>{release=resolve;});};
 window.qaResumeFeed=()=>{gate=null;release?.();};
 window.fetch=async (...args)=>{
  const response=await fetchObserved(...args);
  const target=new URL(typeof args[0]==='string'?args[0]:args[0]?.url??'',location.origin);
  if(target.origin!==location.origin||!/^\\/room\\/[A-HJ-NP-Z2-9]{6}\\/stream$/.test(target.pathname)||response.status!==200)return response;
  const body=response.body.pipeThrough(new TransformStream({async transform(value,controller){
   if(gate)await gate;
   controller.enqueue(value);
  }}));
  return new Response(body,{status:response.status,headers:response.headers});
 };
}"""

def check(browser,origin,width):
    with actor(browser,origin,width) as (a,events),actor(browser,origin,1280) as (b,peer_events):
        a.evaluate(PAUSE_FEED)
        room=join(a,'StalledFeed')
        join(b,'StalledPeer',friend=room)
        ready=b.locator('#room-ready-toggle')
        ready.click()
        expect(ready).to_have_attribute('aria-pressed','true')
        a.locator('#round-start').click()
        for p in (a,b):
            p.wait_for_function('()=>qaControls.frame?.phase==="active"&&qaControls.frame.self?.alive')
            safe_heading(p)
        modal=a.locator('#leave-confirm')
        button=a.locator('#leave')
        button.click()
        expect(modal).to_be_visible()
        before=frame(b)['tick']
        a.evaluate('qaPauseFeed()')
        try:
            expect(a.locator('#status')).to_have_text('Проверяю связь…',timeout=2500)
            expect(modal).to_be_hidden(timeout=750)
            assert a.evaluate('navigator.onLine')
            a.locator('#leave-accept').dispatch_event('click')
            assert events.count('leave')==0
            b.wait_for_function('tick=>qaControls.frame?.phase==="active"&&qaControls.frame.tick>tick+4',arg=before)
        finally:
            a.evaluate('qaResumeFeed()')
        expect(a.locator('#status')).to_have_text('В сети')
        expect(modal).to_be_hidden()
        button.click()
        expect(modal).to_be_visible()
        a.evaluate("r=>{window.qaControlsExpectedClosedStreams=new Set(['/room/'+r+'/stream'])}",room)
        a.locator('#leave-accept').click()
        expect(a.locator('#lobby')).to_be_visible()
        assert events.count('leave')==1
        assert 'leave' not in peer_events
    return {'version':browser.version,'width':width,'stalePromptRetired':True,'freshExitExactlyOnce':True}

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,width in [('chromium',390),('webkit',320)]:
            executable=os.environ.get(kind.upper())
            config={'executable_path':executable} if executable else {}
            with getattr(pw,kind).launch(**config) as browser,app() as origin:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows),flush=True)
