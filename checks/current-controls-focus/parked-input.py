"""Loopback: round start in a parked tab cannot send input before return."""
import json
import os
from playwright.sync_api import expect, sync_playwright
from run import accepted, actor, app, join, press_record

def check(browser,origin,width):
    with actor(browser,origin,width) as (guest,_),actor(browser,origin,1280) as (host,_):
        room=join(host,'ParkHost')
        join(guest,'ParkGuest',friend=room)
        inputs=[]
        guest.on('request',lambda r:inputs.append(c) if (c:=press_record(r)) else None)
        ready=guest.locator('#room-ready-toggle')
        ready.click()
        expect(ready).to_have_attribute('aria-pressed','true')
        guest.evaluate("""()=>{
          Object.defineProperty(document,'hidden',{value:true,configurable:true});
          document.dispatchEvent(new Event('visibilitychange'));
        }""")
        try:
            host.locator('#round-start').click()
            guest.wait_for_function('()=>qaControls.frame?.phase==="active"&&qaControls.frame.self?.alive')
            guest.wait_for_timeout(225)
            assert not inputs,inputs
        finally:
            guest.evaluate("delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))")
        board=guest.locator('#board')
        board.focus()
        accepted(guest,lambda:guest.keyboard.press('ArrowDown'),False,
                 condition=lambda p:1.55<p['angle']<1.6)
        assert len(inputs)==1,inputs
    return {'version':browser.version,'width':width,'parkedStartNoInput':True,'freshInputAcknowledged':True}

if __name__=='__main__':
    with sync_playwright() as pw,app() as origin:
        for engine,env,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
            config={'executable_path':os.environ[env]} if os.getenv(env) else {}
            with getattr(pw,engine).launch(**config) as browser:
                print(json.dumps(check(browser,origin,width)),flush=True)
