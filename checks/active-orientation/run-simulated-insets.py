"""QA-17 active, held-touch orientation changes in actual Chromium."""
import hashlib
import json
import math
import os
from pathlib import Path
import sys
from playwright.sync_api import sync_playwright,expect

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent/'current-controls-focus'))
import run as controls  # noqa: E402
from run import accepted,actor,app,center,facts,frame,join,safe_heading,result_list  # noqa: E402
controls.OBSERVE += chr(10)+(HERE/'observe.js').read_text()
CLOCK=controls.CLOCK
FILES=('online/public/client.js','online/public/style.css','online/public/motion.js','unified/shell.css','online/public/index.html')
SOURCE={name:hashlib.sha256((HERE.parents[1]/name).read_bytes()).hexdigest() for name in FILES}


def angle_diff(x,y):
    return abs(math.atan2(math.sin(x-y),math.cos(x-y)))


def stage_mobile(browser,origin,initial,left=False):
    with actor(browser,origin,390,True) as (mobile,changes),actor(browser,origin,1280) as (peer,peer_changes):
        cdp=mobile.context.new_cdp_session(mobile)
        # Rewrite the fixture CSS env() inputs only. Browser rules, layout,
        # clip coordinates and touches remain real and unmodified.
        style=(HERE.parents[1]/'online/public/style.css').read_text()
        for edge in ('top','right','bottom','left'):
            style=style.replace('env(safe-area-inset-'+edge+')','var(--inset-fixture-'+edge+',0px)')
        mobile.route(origin+'/style.css',lambda r:r.fulfill(status=200,content_type='text/css',body=style))
        mobile.reload(wait_until='domcontentloaded')
        strict_insets=True
        applied={}
        def rotate(w,h,landscape):
            cdp.send('Emulation.setDeviceMetricsOverride',{'width':w,'height':h,'deviceScaleFactor':2,'mobile':True,
                'screenWidth':w,'screenHeight':h,'screenOrientation':{'type':'landscapePrimary' if landscape else 'portraitPrimary',
                                                                    'angle':90 if landscape else 0}})
            applied.clear()
            applied.update(dict(top=0,bottom=21,left=47,right=47) if landscape else dict(top=47,bottom=34,left=0,right=0))
            if strict_insets:
                observed=mobile.evaluate('''insets => {
                  for(const [edge,value] of Object.entries(insets))document.documentElement.style.setProperty('--inset-fixture-'+edge,value+'px');
                  const probe=document.createElement('span');probe.style.padding='var(--inset-fixture-top) var(--inset-fixture-right) var(--inset-fixture-bottom) var(--inset-fixture-left)';
                  document.body.append(probe);
                  const s=getComputedStyle(probe),v=Object.fromEntries(['top','right','bottom','left'].map(k=>[k,parseInt(s.getPropertyValue('padding-'+k))]));
                  probe.remove();return v;
                }''',arg=applied)
                assert observed==applied,(observed,applied)
            mobile.wait_for_function("""({w,h,landscape})=>innerWidth===w&&innerHeight===h&&
              matchMedia(landscape?'(orientation: landscape)':'(orientation: portrait)').matches&&
              screen.orientation.angle===(landscape?90:0)""",arg={'w':w,'h':h,'landscape':landscape})
        def send(kind,points):
            cdp.send('Input.dispatchTouchEvent',{'type':kind,'touchPoints':points})
        w,h=initial
        try:
            rotate(w,h,False)
            if left:
                mobile.locator('.game-options summary').tap()
                mobile.locator('#pref-left').check()
                mobile.locator('.game-options summary').tap()
            room_label=os.getenv('QA_ROOM_LABEL')=='1'
            cue=os.getenv('QA_LINK_CUE')=='1'
            if room_label:mobile.locator('#room-name').fill('Ш'*32)
            room=join(mobile,'QAOrientationTouch',touch=True)
            if room_label:expect(mobile.locator('#room-display-name')).to_have_text('Ш'*32)
            join(peer,'QAOrientationPeer',friend=room)
            original=[p.evaluate("sessionStorage.getItem('snake.resume.v1')") for p in (mobile,peer)]
            assert all(original) and original[0]!=original[1]
            expect(mobile.locator('#waiting-roster-title')).to_contain_text('2')
            with mobile.expect_response(lambda r:r.url.endswith('/start-round')) as reply:
                mobile.locator('#round-start').tap()
            assert reply.value.ok
            board=mobile.locator('#board');boost=mobile.locator('#boost')
            expect(boost).to_be_enabled(timeout=6500)
            expect(mobile.locator('#round-clock')).to_have_text(CLOCK)
            expect(board).to_be_focused()
            for p in (mobile,peer):
                p.wait_for_function("() => qaControls.frame?.phase==='active'&&qaControls.frame.self?.alive")
                safe_heading(p)
            if cue:
                mobile.evaluate('''() => {
                  const node=document.getElementById('link-quality'),text='Обновления игры запаздывают';
                  const show=()=>{if(node.textContent!==text)node.textContent=text;};
                  window.fixtureCue=new MutationObserver(show);window.fixtureCue.observe(node,{childList:true});
                  show();
                }''')
            dimensions=[]
            def geometry(expected,require_focus=False):
                mobile.wait_for_function("""({w,h})=>orientationQA.draw?.width===w&&orientationQA.draw?.height===h""",
                                         arg={'w':expected[0],'h':expected[1]})
                expect(mobile.locator('#round-clock')).to_have_text(CLOCK)
                expect(mobile.locator('#status')).to_have_text('В сети')
                assert mobile.evaluate('()=>document.documentElement.scrollWidth<=innerWidth+1')
                if require_focus:expect(board).to_be_focused()
                result={}
                for target in ('#board','#boost','#round-clock','#leave','#share')+(('#room-display-name',) if room_label else ()):
                    box=mobile.locator(target).bounding_box()
                    assert box is not None, (expected,target)
                    x,y,ww,hh=(box[k] for k in ('x','y','width','height'))
                    assert x>=-1 and y>=-1 and x+ww<=expected[0]+1 and y+hh<=expected[1]+1,(expected,target,box)
                    if target in ('#boost','#leave','#share'):
                        assert min(ww,hh)>=43.95,(expected,target,box)
                    if target=='#room-display-name':
                        assert ww>=24 and hh>0,(expected,target,box)
                    if strict_insets:
                        assert x>=applied['left']-1 and y>=applied['top']-1 and x+ww<=expected[0]-applied['right']+1 and y+hh<=expected[1]-applied['bottom']+1,(expected,target,box,applied)
                    result[target]=[round(v,1) for v in (x,y,ww,hh)]
                assert board.get_attribute('aria-describedby')=='arena-controls'
                assert mobile.locator('#arena-controls .touch-help').evaluate("""e => {
                   const d=e.closest('#arena-controls');return !d.hidden&&getComputedStyle(d).display!=='none'&&
                     e.textContent.includes('Веди пальцем')&&e.textContent.includes('Рывок');
                }""")
                if expected==(320,480):
                    # On the shortest portrait, the full target is inside the
                    # viewport even if other match information needs scrolling.
                    telemetry=mobile.locator('.telemetry').bounding_box()
                    assert result['#boost'][1]+result['#boost'][3]<=expected[1],result
                    assert (result['#boost'][0]<telemetry['x']) is left,(left,result,telemetry)
                box=board.bounding_box()
                boost_point=center(boost)
                assert not box['x']<boost_point['x']<box['x']+box['width'] or not box['y']<boost_point['y']<box['y']+box['height']
                dimensions.append({'viewport':expected,'rectangles':result})
            def check_mapping(expected,previous_angle):
                painted=mobile.evaluate('orientationQA.draw')
                own=frame(mobile)['self'];world=frame(mobile)['world']
                safeX=.29 if own['x']>world['width']/2 else .71
                safeY=.25 if own['y']>world['height']/2 else .75
                # A live user turn to the unchanged angle is a deliberate no-op.
                # Pick a genuinely different direction in the current layout.
                chosen=None
                for xx,yy in ((safeX,safeY),(safeX,1-safeY),(.5,safeY),(.5,1-safeY),(1-safeX,safeY),(1-safeX,1-safeY)):
                    target={**center(board,xx,yy),'id':22}
                    dx,dy=target['x']-painted['x'],target['y']-painted['y']
                    expectedAngle=math.atan2(dy/painted['sy'],dx/painted['sx'])
                    if math.hypot(dx,dy)>35 and angle_diff(expectedAngle,previous_angle)>.3:
                        chosen=target,expectedAngle;break
                assert chosen and own['alive'] and painted['width']==expected[0],(expected,own,painted)
                target,expectedAngle=chosen
                cmd=accepted(mobile,lambda:send('touchStart',[target]),False,
                             lambda c:angle_diff(c['angle'],expectedAngle)<.47)
                end=mobile.evaluate('orientationQA.touches.at(-1)')
                assert end['currentDraw'] and end['extent']>20 and [end['width'],end['height']]==list(expected)
                assert angle_diff(cmd['angle'],end['angle'])<.32,(expected,cmd['angle'],end['angle'])
                send('touchEnd',[])
                return round(angle_diff(cmd['angle'],end['angle']),3)
            geometry((w,h),True)
            transitions=[]
            for next_view,landscape in (((h,w),True),((w,h),False)):
                expect(board).to_be_focused()
                old=frame(peer)
                start=accepted(mobile,lambda:send('touchStart',[{**center(boost),'id':11}]),True)
                observed_before=len(facts(mobile))
                rotate(*next_view,landscape)
                geometry(next_view)
                event_facts=facts(mobile)[observed_before:]
                cancelled=any(e['kind'] in ('pointercancel','lostpointercapture') and e['trusted'] and e['target']=='boost' for e in event_facts)
                if cancelled:
                    mobile.wait_for_function("""seq=>qaControls.frame.self.ack>seq&&!qaControls.frame.self.boost""",arg=start['seq'])
                    send('touchEnd',[])
                else:
                    # Emulated rotation may preserve a genuine held pointer;
                    # once released, its boost must no longer be active.
                    accepted(mobile,lambda:send('touchEnd',[]),False)
                expect(boost).to_have_attribute('aria-pressed','false')
                expect(boost).to_be_enabled()
                assert mobile.evaluate("sessionStorage.getItem('snake.resume.v1')")==original[0]
                peer.wait_for_function("""({tick,leftMs})=>qaControls.frame.phase==='active'&&
                   qaControls.frame.tick>=tick+4&&qaControls.frame.leftMs<leftMs""",arg=old,timeout=4000)
                post=frame(peer)
                error=check_mapping(next_view,start['angle'])
                # Re-press from the new hit target, not original coordinates.
                held={**center(boost),'id':11}
                accepted(mobile,lambda:send('touchStart',[held]),True)
                accepted(mobile,lambda:send('touchEnd',[]),False)
                expect(board).to_be_focused()
                transitions.append({'view':next_view,'trustedCancellationOnRotation':cancelled,'aimAngleDifferenceRad':error,
                                    'peerClockAdvancedMs':old['leftMs']-post['leftMs']})
            for p,locator in zip((mobile,peer),original):
                expect(p.locator('#round-results li')).to_have_count(2,timeout=23000)
                assert p.evaluate("sessionStorage.getItem('snake.resume.v1')")==locator
            assert result_list(mobile)==result_list(peer)
            assert changes==['room','start-round'] and peer_changes==['room']
            marks=mobile.evaluate('orientationQA.orientations')
            assert any(row['type']=='change' and row['trusted'] and row['angle']==90 for row in marks)
            assert any(row['type']=='change' and row['trusted'] and row['angle']==0 for row in marks)
            return {'syntheticViewport':initial,'leftHanded':left,'transitions':transitions,'layouts':dimensions,'sameSeatsAndVisibleResult':True,
             'orientationEventsTrusted':True,'automaticNewJoinOrResume':0,'syntheticCssInsets':strict_insets,'roomLabel':room_label,'syntheticCue':cue}
        finally:cdp.detach()


if __name__=='__main__':
    with app() as origin,sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),headless=True,args=['--disable-dev-shm-usage','--no-proxy-server'])
        cases=[((390,844),False),((320,568),True),((320,480),False),((320,480),True)]
        shape=os.getenv('QA_INSET_SHAPE','')
        if os.getenv('QA_TALL_ONLY')=='1':shape='tall'
        if shape:cases=[cases[{'tall':0,'medium':1,'short':2,'shortleft':3}[shape]]]
        for val,left in cases:
            print(json.dumps({'chromium':browser.version,'sourceSha256':SOURCE,**stage_mobile(browser,origin,val,left)}),flush=True)
        browser.close()
