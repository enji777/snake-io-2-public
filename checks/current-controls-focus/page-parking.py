"""Browser-enforced real controls; injected lifecycle edges, not physical Safari."""
import json
import os
from playwright.sync_api import expect, sync_playwright
from run import accepted, actor, app, join, safe_heading

def check(browser,origin,width):
    with actor(browser,origin,width) as (page,mutations):
        join(page,'PageParkingFixture','sandbox')
        page.wait_for_function('()=>qaControls.frame?.self?.alive===true')
        board,boost=page.locator('#board'),page.locator('#boost')
        safe_heading(page)
        down=lambda:page.keyboard.down('Space')
        up=lambda:page.keyboard.up('Space')
        previous=accepted(page,down,True)
        page.evaluate("()=>dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))")
        assert boost.get_attribute('aria-pressed')=='false','pagehide alone left boost held'
        page.wait_for_function("s=>qaControls.frame.self.ack>s&&!qaControls.frame.self.boost",arg=previous['seq'])
        up(); page.keyboard.press('Space')
        assert boost.get_attribute('aria-pressed')=='false','parked page accepted a new press'
        page.evaluate("()=>dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))")
        previous=accepted(page,down,True)
        page.evaluate("()=>{Object.defineProperty(navigator,'onLine',{configurable:true,value:false});dispatchEvent(new Event('offline'));}")
        assert boost.get_attribute('aria-pressed')=='false','offline edge left boost held'
        page.wait_for_function("s=>qaControls.frame.self.ack>s&&!qaControls.frame.self.boost",arg=previous['seq'])
        up(); page.keyboard.press('Space')
        assert boost.get_attribute('aria-pressed')=='false','offline page accepted a new press'
        page.evaluate("()=>{delete navigator.onLine;dispatchEvent(new Event('online'));}")
        expect(boost).to_be_enabled()
        board.focus()
        accepted(page,down,True);accepted(page,up,False)
        assert mutations==['room']
        return {'engine':browser.version,'width':width,'injectedLifecycle':True,'boostReleaseAcknowledged':True,'sameSeat':True,'freshPressResumes':True}

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,width in [('chromium',390),('webkit',768)]:
            config={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**config) as browser,app() as origin:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
