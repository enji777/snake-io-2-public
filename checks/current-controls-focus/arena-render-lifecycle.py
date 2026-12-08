"""Measure only the online arena animation callback, not all browser work."""
import json,os,re
from playwright.sync_api import expect,sync_playwright
from run import actor,app,join

PROBE="""()=>{
 const native=window.requestAnimationFrame.bind(window);
 const q=window.arenaFrameQa={draws:0};
 window.requestAnimationFrame=fn=>native(fn.name==='render'?(time)=>{q.draws++;fn(time);}:fn);
}"""

def draw_count(page):
    return page.evaluate('arenaFrameQa?.draws??0')

with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app() as origin:
    with actor(browser,origin,390,True) as (page,events):
        page.add_init_script(f'({PROBE})();')
        page.reload(wait_until='domcontentloaded')
        expect(page.locator('#lobby')).to_be_visible()
        a=draw_count(page);page.wait_for_timeout(330);lobby=draw_count(page)-a
        room=join(page,'RenderActive','sandbox',touch=True)
        page.wait_for_function('()=>qaControls.frame?.self?.alive===true')
        a=draw_count(page)
        page.wait_for_function('n=>arenaFrameQa.draws>=n+4',arg=a)
        assert page.locator('#board').evaluate('c=>c.width>1&&c.height>1')
        expect(page.locator('#fps')).to_have_text(re.compile(r'^[1-9][0-9]* FPS$'))
        if os.getenv('QA_BASELINE')!='1':
            page.evaluate("()=>dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))")
            a=draw_count(page);page.wait_for_timeout(330);assert draw_count(page)==a
            page.evaluate("()=>dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))")
            page.wait_for_function('n=>arenaFrameQa.draws>=n+4',arg=a)
        page.evaluate("r=>{window.qaControlsExpectedClosedStreams=new Set(['/room/'+r+'/stream']);}",room)
        page.locator('#leave').tap()
        expect(page.locator('#lobby')).to_be_visible()
        expect(page.locator('#fps')).to_have_text('FPS …')
        a=draw_count(page);page.wait_for_timeout(330);returned=draw_count(page)-a
        join(page,'RenderAgain','sandbox',touch=True)
        page.wait_for_function('()=>qaControls.frame?.self?.alive===true')
        a=draw_count(page);page.wait_for_function('n=>arenaFrameQa.draws>=n+4',arg=a)
        if os.getenv('QA_BASELINE')=='1':assert lobby>=5 and returned>=5,(lobby,returned)
        else:assert lobby==returned==0,(lobby,returned)
        assert events==['room','room'],events
        print(json.dumps(dict(browser=browser.version,width=390,lobbyCallbacks=lobby,
                              lobbyAfterLeaveCallbacks=returned,initialAndReenteredArenaDraw=True)))
