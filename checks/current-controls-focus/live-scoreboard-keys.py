"""QA-16/17: keyboard access to the clipped live leaderboard."""
import json
import os
from playwright.sync_api import expect,sync_playwright
from run import actor,app,join,safe_heading

def check(pw,browser,origin):
    others=pw.request.new_context()
    try:
        with actor(browser,origin,320,touch=True) as (page,_):
            room=join(page,'ХозяинТаблицы',touch=True)
            for i in range(4):
                r=others.post(origin+'/room',data={'code':room,'nick':'Соперник '+str(i)},timeout=5000)
                assert r.status==201
            page.locator('#round-start').tap()
            page.wait_for_function('()=>qaControls.frame?.phase==="active"',timeout=6000)
            safe_heading(page)
            scores=page.locator('#scores')
            expect(scores.locator('li')).to_have_count(5)
            assert scores.evaluate('e=>e.scrollHeight>e.clientHeight')
            board=page.locator('#board');board.focus()
            page.keyboard.press('Tab')
            expect(scores).to_be_focused(timeout=1200)
            last=None
            def command(r):
                nonlocal last
                if r.method=='POST' and r.url.endswith('/input'):last=r.post_data_json
            page.on('request',command)
            page.keyboard.press('End')
            page.wait_for_function("""()=>{const e=document.querySelector('#scores');
                return e.scrollTop>0&&e.scrollTop+e.clientHeight>=e.scrollHeight-1}""",timeout=1700)
            page.keyboard.press('Home')
            page.wait_for_function("()=>document.querySelector('#scores').scrollTop===0",timeout=1700)
            page.keyboard.press('ArrowDown')
            page.wait_for_function("()=>document.querySelector('#scores').scrollTop>0",timeout=1700)
            assert last is None
            page.keyboard.press('Tab')
            expect(page.locator('#boost')).to_be_focused()
            assert page.evaluate('qaControls.frame.phase==="active"')
            return {'engine':browser.version,'width':320,'tabReachable':True,'homeEndAndArrow':True,
                    'noSteeringFromScores':True,'boostNext':True,'activeRoundContinued':True}
    finally:
        others.dispose()

if __name__=='__main__':
    rows=[]
    with sync_playwright() as pw:
        for kind in os.getenv('QA_ENGINES','chromium,webkit').split(','):
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app() as origin:
                rows.append(check(pw,browser,origin))
    print(json.dumps(rows,ensure_ascii=False),flush=True)
