"""QA-16/17. Touch-scroll an eight-seat final; zero-inset fallback is explicit."""
import json,os
from contextlib import ExitStack
from urllib.request import Request,urlopen
from playwright.sync_api import expect,sync_playwright
from run import app,actor,join

def check(pw,browser,origin):
    others=pw.request.new_context()
    try:
        with actor(browser,origin,390,True) as (page,events),ExitStack() as peers:
            cdp=page.context.new_cdp_session(page)
            zero_insets=os.getenv('QA_ZERO_INSETS')=='1'
            def layout(w,h,wide):
                inset=dict(top=0,bottom=21,left=47,right=47) if wide else dict(top=47,bottom=34,left=0,right=0)
                cdp.send('Emulation.setDeviceMetricsOverride',{'width':w,'height':h,'deviceScaleFactor':2,'mobile':True,
                    'screenWidth':w,'screenHeight':h,'screenOrientation':{'type':'landscapePrimary' if wide else 'portraitPrimary','angle':90 if wide else 0}})
                if zero_insets:inset=dict(top=0,bottom=0,left=0,right=0)
                else:cdp.send('Emulation.setSafeAreaInsetsOverride',{'insets':inset})
                page.wait_for_function('([w,h])=>innerWidth===w&&innerHeight===h',arg=[w,h])
                return inset
            def touch(kind,x=0,y=0):
                p=[] if kind=='touchEnd' else [{'id':51,'x':x,'y':y}]
                cdp.send('Input.dispatchTouchEvent',{'type':kind,'touchPoints':p})
            layout(320,480,False)
            room=join(page,'ХозяинТеста',touch=True)
            for n in range(7):
                req=others.post(origin+'/room',data={'code':room,'nick':f'Соперник{n+1}'},timeout=5500)
                assert req.status==201
                seat=req.json()
                peers.enter_context(urlopen(Request(origin+'/room/'+room+'/stream',
                    headers={'Authorization':'Bearer '+seat['token']}),timeout=4))
            page.wait_for_function('()=>qaControls.frame?.playersCount===8')
            page.locator('#round-start').tap()
            results=page.locator('#round-results')
            expect(results.locator('li')).to_have_count(8,timeout=14000)
            key=page.evaluate("sessionStorage.getItem('snake.resume.v1')")
            inset=layout(480,320,True)
            if os.getenv('QA_PROFILE')=='1':
                page.locator('#open-guest-next-profile').tap()
                dialog=page.locator('#shell-profile')
                close=page.locator('[data-shell-close="shell-profile"]')
                expect(dialog).to_be_visible()
                def profile_geometry(w,h,knobs):
                    for loc in (dialog,close):
                        r=loc.bounding_box()
                        assert r and r['x']>=knobs['left']-1 and r['y']>=knobs['top']-1 and r['x']+r['width']<=w-knobs['right']+1 and r['y']+r['height']<=h-knobs['bottom']+1,(w,h,loc,r,knobs)
                        if loc==close:assert r['height']>=44
                profile_geometry(480,320,inset)
                profile_geometry(320,480,layout(320,480,False))
                frame=page.frame_locator('#shell-profile-frame')
                frame.locator('#auth [name=username]').fill('MobileFinalFresh')
                frame.locator('#auth [name=password]').fill('disposable mobile profile test 139')
                frame.locator('#auth [value=register]').tap()
                expect(frame.locator('#balance')).to_have_text('Игровые монеты: 100')
                expect(frame.locator('#matches li')).to_have_count(0)
                inset=layout(480,320,True)
                profile_geometry(480,320,inset)
                close.tap()
                expect(dialog).to_be_hidden()
                expect(results.locator('li')).to_have_count(8)
                page.locator('#overlay .notice').evaluate('e=>e.scrollTop=0')
            notice=page.locator('#overlay .notice')
            button=page.locator('#round-start')
            notice_box=notice.bounding_box()
            assert notice_box['x']>=inset['left'] and notice_box['x']+notice_box['width']<=480-inset['right']
            assert notice_box['y']>=inset['top'] and notice_box['y']+notice_box['height']<=320-inset['bottom']
            assert notice.evaluate('e=>e.scrollHeight>e.clientHeight')
            assert page.evaluate('()=>innerWidth===document.documentElement.scrollWidth')
            def current_target():
                now=button.bounding_box(); box=notice.bounding_box()
                if not now or now['y']+3<box['y'] or now['y']+now['height']>box['y']+box['height']+1:return None
                x,y=now['x']+now['width']/2,now['y']+now['height']/2
                return dict(x=x,y=y) if button.evaluate('(e,p)=>document.elementFromPoint(p.x,p.y)===e',dict(x=x,y=y)) else None
            before=notice.evaluate('e=>e.scrollTop')
            for _ in range(12):
                if current_target():break
                box=notice.bounding_box();x=box['x']+6;y1=box['y']+box['height']-12;y2=box['y']+12
                touch('touchStart',x,y1)
                for i in range(1,9):
                    touch('touchMove',x,y1+(y2-y1)*i/8)
                    page.wait_for_timeout(12)
                touch('touchEnd')
                page.wait_for_timeout(100)
            assert notice.evaluate('e=>e.scrollTop')>before
            target=current_target()
            assert target and button.bounding_box()['height']>=44
            assert key==page.evaluate("sessionStorage.getItem('snake.resume.v1')")
            touch('touchStart',**target);touch('touchEnd')
            expect(results).to_be_hidden()
            assert events==['room','start-round','start-round'],events
            assert key==page.evaluate("sessionStorage.getItem('snake.resume.v1')")
            return dict(engine=browser.version,width=480,height=320,seats=8,manualTouchScroll=True,
                        replayHitTest=True,sameSeat=True,onlyExplicitReplay=True,nonzeroInsetsEmulated=not zero_insets,
                        profileChecked=os.getenv('QA_PROFILE')=='1')
    finally:others.dispose()

if __name__=='__main__':
    with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app('keyboard-final-fixture.mjs') as origin:
        print(json.dumps(check(pw,browser,origin)),flush=True)
