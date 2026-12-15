"""Actual WebKit viewport layout, with test-only synthetic CSS safe-area values."""
import json,os,sys
from pathlib import Path
from playwright.sync_api import expect,sync_playwright

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent/'current-controls-focus'))
from run import accepted,actor,app,join,safe_heading,result_list  # noqa: E402

def play(browser,origin,initial,left):
    style=(HERE.parents[1]/'online/public/style.css').read_text()
    for edge in ('top','right','bottom','left'):
        style=style.replace('env(safe-area-inset-'+edge+')','var(--inset-fixture-'+edge+',0px)')
    with actor(browser,origin,initial[0],True) as (mobile,changes),actor(browser,origin,1280) as (peer,peer_changes):
        mobile.route(origin+'/style.css',lambda r:r.fulfill(status=200,content_type='text/css',body=style))
        mobile.reload(wait_until='domcontentloaded')
        def resize(w,h,wide):
            inset=dict(top=0,bottom=21,left=47,right=47) if wide else dict(top=47,bottom=34,left=0,right=0)
            mobile.set_viewport_size(dict(width=w,height=h))
            mobile.evaluate('''insets=>{
               for(const [edge,value] of Object.entries(insets))document.documentElement.style.setProperty('--inset-fixture-'+edge,value+'px');
            }''',arg=inset)
            mobile.wait_for_function('''({w,h})=>innerWidth===w&&innerHeight===h&&matchMedia('(pointer:coarse)').matches''',arg=dict(w=w,h=h))
            return inset
        w,h=initial
        inset=resize(w,h,False)
        if left:
            mobile.locator('.game-options summary').tap()
            mobile.locator('#pref-left').check()
            mobile.locator('.game-options summary').tap()
        name='Ш'*32
        mobile.locator('#room-name').fill(name)
        room=join(mobile,'WebKitInsetsTouch',touch=True)
        expect(mobile.locator('#room-display-name')).to_have_text(name)
        join(peer,'WebKitInsetsPeer',friend=room)
        expect(mobile.locator('#waiting-roster-title')).to_contain_text('2')
        peer.locator('#room-ready-toggle').click()
        expect(peer.locator('#room-ready-toggle')).to_have_attribute('aria-pressed','true')
        expect(mobile.locator('#waiting-roster-list li').filter(has_text='WebKitInsetsPeer')).to_contain_text('Готов')
        expect(mobile.locator('#waiting-roster-list .waiting-roster-link')).to_have_count(0)
        mobile.bring_to_front()
        with mobile.expect_response(lambda r:r.url.endswith('/start-round')) as reply:mobile.locator('#round-start').tap()
        assert reply.value.ok,(reply.value.status,reply.value.text())
        for p in (mobile,peer):
            p.wait_for_function('()=>qaControls.frame?.phase==="active"&&qaControls.frame.self?.alive')
            safe_heading(p)
        original=[p.evaluate("sessionStorage.getItem('snake.resume.v1')") for p in (mobile,peer)]
        mobile.evaluate('''() => {
          const node=document.getElementById('link-quality'),text='Обновления игры запаздывают';
          const show=()=>{if(node.textContent!==text)node.textContent=text;};
          window.fixtureCue=new MutationObserver(show);window.fixtureCue.observe(node,{childList:true});
          show();
        }''')
        boxes=[]
        for i,(width,height,wide) in enumerate(((w,h,False),(h,w,True),(w,h,False))):
            if i:inset=resize(width,height,wide)
            mobile.wait_for_function('()=>qaControls.frame?.phase==="active"&&qaControls.frame.self?.alive')
            # Give the native resize handler and Canvas draw one visual frame.
            mobile.evaluate('()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
            if (not wide and height>=701 or wide and os.getenv('QA_WIDE_LARGE_TEXT')=='1') and os.getenv('QA_LARGE_TEXT')=='1':
                mobile.locator('html').evaluate('el=>el.style.fontSize="200%"')
            elif wide and os.getenv('QA_LARGE_TEXT')=='1':
                mobile.locator('html').evaluate('el=>el.style.fontSize="100%"')
            if not wide and height>=701:
                expect(mobile.locator('main > header')).to_be_hidden()
            geometry=mobile.evaluate('''()=>({w:innerWidth,scroll:document.documentElement.scrollWidth,
                 over:[...document.querySelectorAll('main,main *')].map(e=>[e.id||e.className,e.getBoundingClientRect().right])
                     .filter(([,right])=>right>innerWidth+1).slice(0,20)})''')
            assert geometry['scroll']<=geometry['w']+1,(i,geometry)
            captured={}
            for id in ('board','room-display-name','boost','round-clock','leave','share'):
                b=mobile.locator('#'+id).bounding_box()
                assert b and b['x']>=inset['left']-1 and b['y']>=inset['top']-1 and b['x']+b['width']<=width-inset['right']+1 and b['y']+b['height']<=height-inset['bottom']+1,(i,id,b,inset,
                    mobile.evaluate('''()=>{const board=document.querySelector('#board'),s=getComputedStyle(board);return {scrollY,
                      tall:matchMedia('(orientation:portrait) and (max-width:500px) and (min-height:701px) and (pointer:coarse)').matches,
                      reserve:s.getPropertyValue('--portrait-text-reserve'), board:[board.getBoundingClientRect().y,s.height],
                      rect:document.querySelector('.foot').getBoundingClientRect().y};}'''))
                captured[id]=b
            assert captured['room-display-name']['width']>=24 and captured['boost']['height']>=55.9,captured
            boxes.append([width,height,round(captured['boost']['y']+captured['boost']['height'],1)])
            board=mobile.locator('#board')
            # Real WebKit touch tap, different target point each time.
            spot=(((.24,.25),(.78,.30),(.61,.74))[i])
            b=captured['board']
            accepted(mobile,lambda:mobile.touchscreen.tap(b['x']+spot[0]*b['width'],b['y']+spot[1]*b['height']),False)
            # Keyboard witness for sustained boost: avoid inferring a held
            # WebKit touch from the short Playwright tap gesture.
            board.focus()
            accepted(mobile,lambda:mobile.keyboard.down('Space'),True)
            accepted(mobile,lambda:mobile.keyboard.up('Space'),False)
        for p,original_seat in zip((mobile,peer),original):
            expect(p.locator('#round-results li')).to_have_count(2,timeout=24000)
            assert p.evaluate("sessionStorage.getItem('snake.resume.v1')")==original_seat
        assert result_list(mobile)==result_list(peer)
        if h>=701:
            expect(mobile.locator('main > header')).to_be_visible()
            expect(mobile.locator('#shell-account-button')).to_be_enabled()
        assert changes==['room','start-round'] and peer_changes==['room']
        return dict(viewports=boxes,left=left,syntheticCssInsets=True,touchDirectionAcknowledged=True,keyboardBoostAcknowledged=True,sameSeatsAndFinal=True)

if __name__=='__main__':
    engine=os.getenv('QA_ENGINE','webkit')
    with app() as origin,sync_playwright() as pw:
        browser=getattr(pw,engine).launch(executable_path=os.environ.get('CHROMIUM' if engine=='chromium' else 'WEBKIT'))
        cases=[((320,480),False),((320,480),True),((390,844),False)]
        if os.getenv('QA_TALL_ONLY')=='1':cases=[((int(os.getenv('QA_TALL_WIDTH','390')),int(os.getenv('QA_TALL_HEIGHT','844'))),False)]
        for initial,left in cases:
            print(json.dumps({engine:browser.version,'portraitText':200 if os.getenv('QA_LARGE_TEXT')=='1' else 100,**play(browser,origin,initial,left)}),flush=True)
        browser.close()
