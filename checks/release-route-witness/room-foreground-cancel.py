"""Loopback: a pending directory fetch cannot delay the next confirmed read."""
import os
import json
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'current-controls-focus'))
from playwright.sync_api import expect, sync_playwright
from run import actor,app,join

def check(browser,origin,width,cause):
    with actor(browser,origin,1280) as (host,_),actor(browser,origin,width) as (guest,writes):
        guest.evaluate("""()=>{
          const real=window.fetch,probe={reads:0,aborts:0};window.directoryProbe=probe;
          window.fetch=(url,init)=>{
            if(url!=='/rooms'||++probe.reads!==1)return real(url,init);
            return new Promise((ok,fail)=>init.signal.addEventListener('abort',()=>{
              probe.aborts++;fail(new DOMException('aborted test read','AbortError'));
            },{once:true}));
          };
        }""")
        guest.locator('#room-directory summary').click()
        guest.wait_for_function('()=>directoryProbe.reads===1',timeout=1500)
        host.locator('#room-access').select_option('open')
        room=join(host,'FreshCard','sandbox')
        if cause=='reopen':
            guest.locator('#room-directory summary').click()
            expect(guest.locator('#room-directory')).not_to_have_attribute('open','')
            guest.locator('#room-directory summary').click()
        else:
            guest.evaluate("""cause=>{
              if(cause==='offline'){
                Object.defineProperty(navigator,'onLine',{value:false,configurable:true});
                dispatchEvent(new Event('offline'));
                delete navigator.onLine;dispatchEvent(new Event('online'));
              }else{
                Object.defineProperty(document,'hidden',{value:true,configurable:true});
                document.dispatchEvent(new Event('visibilitychange'));
                delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));
              }
            }""",cause)
        state=guest.locator('button[data-room-code="'+room+'"]')
        expect(state).to_contain_text('FreshCard',timeout=1800)
        expect(state).not_to_have_attribute('aria-disabled','true')
        assert guest.evaluate('()=>directoryProbe')=={'reads':2,'aborts':1}
        assert not writes
        return dict(engine=browser.version,width=width,cause=cause,cancelledOldRead=True,
                    exactlyOneFreshRead=True,newRoomVisible=True,noAdmission=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,name,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
            if name in os.environ:
                with getattr(pw,kind).launch(executable_path=os.environ[name]) as browser,app() as origin:
                    for cause in os.getenv('QA_CAUSES','visibility,reopen,offline').split(','):
                        rows.append(check(browser,origin,width,cause))
        assert rows
        print(json.dumps(rows))
