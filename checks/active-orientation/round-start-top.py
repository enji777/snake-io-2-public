"""Loopback: the arena opens at its top after the waiting screen recedes."""
import json, os, sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent/'current-controls-focus'))
from run import actor, app, join

def check(browser,origin):
    style=(HERE.parents[1]/'online/public/style.css').read_text()
    style=style.replace('env(safe-area-inset-top)','47px').replace('env(safe-area-inset-bottom)','34px')
    with actor(browser,origin,320,True,init_script="""Object.defineProperty(navigator,'share',{
        configurable:true,value:()=>Promise.reject(new Error('QA share disabled'))
    })""") as (p,events),actor(browser,origin,1280) as (peer,peer_events):
        p.route(origin+'/style.css',lambda r:r.fulfill(status=200,content_type='text/css',body=style))
        p.set_viewport_size(dict(width=320,height=740))
        p.reload(wait_until='domcontentloaded')
        p.locator('#room-name').fill('Ш'*32)
        room=join(p,'ForegroundStartA',touch=True)
        join(peer,'ForegroundStartB',friend=room)
        expect(p.locator('#round-start-roster-note')).to_have_text('Подключены: 2 из 2.')
        p.bring_to_front()
        p.locator('html').evaluate('el=>el.style.fontSize="200%"')
        start=p.locator('#round-start')
        start.scroll_into_view_if_needed()
        scrolling=p.evaluate("""() => {
          scrollTo(0,document.documentElement.scrollHeight);
          return scrollY;
        }""")
        assert scrolling>=55,scrolling
        start.tap()
        p.wait_for_function('()=>qaControls.frame?.phase==="active"&&qaControls.frame.self?.alive')
        geometry=p.evaluate("""()=>{
          const bounds=id=>{const r=document.getElementById(id).getBoundingClientRect();return [r.top,r.bottom];};
          return {scroll:scrollY,title:bounds('room-display-name'),buttons:bounds('native-share'),
            boost:bounds('boost'),clock:bounds('round-clock'),h:innerHeight};
        }""")
        assert geometry['scroll']<=2 and geometry['title'][0]>=46,geometry
        assert geometry['boost'][1]<=707,geometry
        assert events==['room','start-round'] and peer_events==['room']
        # A later active snapshot must not override intentional scrolling.
        assert p.evaluate('scrollTo(0,50);scrollY')>=30
        p.wait_for_timeout(200)
        assert p.evaluate('scrollY')>=30
        return dict(engine=browser.browser_type.name,before=scrolling,after=geometry,
                    intentionalScrollingDuringMatchPreserved=True,fixtureShareOnly=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        for engine,env in [('chromium','CHROMIUM'),('webkit','WEBKIT')]:
            if engine not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            with getattr(pw,engine).launch(executable_path=os.environ[env]) as browser,app() as origin:
                print(json.dumps(check(browser,origin)),flush=True)
