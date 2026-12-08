"""QA-16/17: manual invite keeps the current match controls on a short screen."""
import json
import os
from playwright.sync_api import sync_playwright,expect
from run import accepted,actor,app,center,frame,join,safe_heading

def match(browser,origin,left,landscape=False):
    with actor(browser,origin,320,touch=True) as (page,events),actor(browser,origin,1280) as (peer,peer_events):
        width,height=(480,320) if landscape else (320,480)
        page.set_viewport_size({'width':width,'height':height})
        if left:
            page.locator('.game-options summary').tap()
            page.locator('#pref-left').check()
            page.locator('.game-options summary').tap()
        room=join(page,'InviteShortHost',touch=True)
        join(peer,'InviteShortPeer',friend=room)
        page.locator('#round-start').tap()
        for p in (page,peer):
            p.wait_for_function('()=>qaControls.frame?.phase==="active"&&qaControls.frame.self?.alive')
            safe_heading(p)
        page.evaluate("""()=>Object.defineProperty(navigator,'clipboard',{value:{
          writeText:()=>Promise.reject(new Error('clipboard unavailable in fixture'))
        }})""")
        page.evaluate('window.scrollTo(0,0)')
        boost=page.locator('#boost');board=page.locator('#board')
        before=boost.bounding_box();board_before=board.bounding_box()
        old_peer=frame(peer)
        page.locator('#share').tap()
        fallback=page.locator('#invite-fallback')
        expect(fallback).to_be_visible()
        expect(page.locator('#invite-link')).to_have_value(origin+'/?room='+room)
        expect(page.locator('#invite-link')).to_be_focused()
        after=boost.bounding_box();board_after=board.bounding_box()
        assert all(abs(board_before[k]-board_after[k])<2 for k in ('x','y','width','height')),(board_before,board_after)
        assert abs(before['y']-after['y'])<2 and 0<=after['y'] and after['y']+after['height']<=height,(before,after)
        assert page.evaluate('document.documentElement.scrollWidth===innerWidth')
        dismiss=page.locator('#dismiss-invite')
        dismiss.scroll_into_view_if_needed()
        assert dismiss.evaluate("e=>{const r=e.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight+1 && r.bottom<=e.closest('#invite-fallback').getBoundingClientRect().bottom+1}")
        assert page.evaluate('window.scrollY')==0
        peer.wait_for_function("""old=>qaControls.frame.phase==='active'&&
           qaControls.frame.tick>old.tick && qaControls.frame.leftMs<old.leftMs""",arg=old_peer)
        page.keyboard.press('Escape')
        expect(fallback).to_be_hidden()
        expect(page.locator('#share')).to_be_focused()
        board.focus()
        assert page.evaluate('matchMedia("(pointer:coarse)").matches')
        touch_ack=browser.browser_type.name=='chromium'
        if touch_ack:
            cdp=page.context.new_cdp_session(page)
            try:
                point={**center(boost),'id':41}
                accepted(page,lambda:cdp.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[point]}),True)
                accepted(page,lambda:cdp.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]}),False)
            finally:cdp.detach()
        else:
            accepted(page,lambda:page.keyboard.down('Space'),True)
            accepted(page,lambda:page.keyboard.up('Space'),False)
        expect(page.locator('#room-code')).to_have_text(room)
        assert events==['room','start-round'] and peer_events==['room']
        return {'engine':browser.version,'view':[width,height],'leftHanded':left,
          'boostBottomBefore':round(before['y']+before['height'],1),
          'boostBottomWhileSharing':round(after['y']+after['height'],1),
          'peerClockAdvanced':True,'freshBoostAccepted':True,'boostSource':'touch' if touch_ack else 'keyboard','roomUnchanged':True}

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for engine in os.getenv('QA_ENGINES','chromium,webkit').split(','):
            options={'executable_path':os.environ['CHROMIUM']} if engine=='chromium' else {}
            with getattr(pw,engine).launch(**options) as browser,app() as origin:
                for landscape in (False,True):
                    for left in (False,True):rows.append(match(browser,origin,left,landscape))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
