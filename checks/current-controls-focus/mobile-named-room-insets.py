"""QA-17: real Chromium safe-area env values, off-device touch and rotation."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import accepted,actor,app,center,frame,join,safe_heading

def run(browser,origin,left,signed):
    with actor(browser,origin,390,True) as (p,events),actor(browser,origin,1280) as (peer,peer_events):
        if signed:
            shop=p.context.new_page()
            shop.goto(origin+'/profile',wait_until='domcontentloaded')
            shop.locator('#auth [name=username]').fill('MobileAreaLeft' if left else 'MobileAreaRight')
            shop.locator('#auth [name=password]').fill('disposable mobile safe area phrase 228')
            shop.locator('#auth [value=register]').click()
            item=shop.locator('button[data-item-id=sunset]')
            item.click();shop.locator('#shop-accept').click()
            expect(shop.locator('#balance')).to_have_text('Игровые монеты: 0')
            item.click();expect(shop.locator('#equipped')).to_contain_text('Закат')
            shop.close()
            p.bring_to_front()
        cdp=p.context.new_cdp_session(p)
        def rotate(w,h,wide):
            inset=dict(top=0,bottom=21,left=47,right=47) if wide else dict(top=47,bottom=34,left=0,right=0)
            cdp.send('Emulation.setDeviceMetricsOverride',{'width':w,'height':h,'deviceScaleFactor':2,'mobile':True,
                'screenWidth':w,'screenHeight':h,'screenOrientation':{'type':'landscapePrimary' if wide else 'portraitPrimary',
                                                                    'angle':90 if wide else 0}})
            cdp.send('Emulation.setSafeAreaInsetsOverride',{'insets':inset})
            p.wait_for_function('''({w,h,inset})=>{
                let q=document.querySelector('#qa-safe');
                if(!q){q=document.createElement('span');q.id='qa-safe';q.style.cssText='position:fixed;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';document.body.append(q);}
                const a=getComputedStyle(q);
                return innerWidth===w&&innerHeight===h&&a.paddingTop===inset.top+'px'&&a.paddingLeft===inset.left+'px'&&a.paddingBottom===inset.bottom+'px'&&a.paddingRight===inset.right+'px';
            }''',arg=dict(w=w,h=h,inset=inset))
            return inset
        knobs=rotate(320,480,False)
        if left:
            p.locator('.game-options summary').tap()
            p.locator('#pref-left').check()
            p.locator('.game-options summary').tap()
        name='Ш'*32
        p.locator('#room-name').fill(name)
        room=join(p,'AreaTouch',touch=True)
        expect(p.locator('#room-display-name')).to_have_text(name)
        join(peer,'AreaPeer',friend=room)
        p.locator('#round-start').tap()
        expect(p.locator('#boost')).to_be_enabled(timeout=6500)
        if signed:expect(p.locator('#player-skin')).to_have_text('Облик: Закат')
        safe_heading(p);safe_heading(peer)
        out=[]
        for w,h,wide in [(320,480,False),(480,320,True),(320,480,False)]:
            if out:knobs=rotate(w,h,wide)
            p.wait_for_function('()=>qaControls.frame?.phase==="active"')
            assert p.evaluate('()=>document.documentElement.scrollWidth <= innerWidth+1')
            boxes={}
            cue=os.getenv('QA_LINK_CUE')=='1'
            if cue:
                p.evaluate('''() => {
                  const node=document.getElementById('link-quality'),text='Обновления игры запаздывают';
                  const show=()=>{if(node.textContent!==text)node.textContent=text;};
                  if(!window.fixtureCue){window.fixtureCue=new MutationObserver(show);window.fixtureCue.observe(node,{childList:true});}
                  show();
                }''')
            for target in ['#board','#round-clock','#boost','#leave','#share','#room-display-name']:
                r=p.locator(target).bounding_box()
                assert r and r['x']>=knobs['left']-1 and r['y']>=knobs['top']-1 and r['x']+r['width']<=w-knobs['right']+1 and r['y']+r['height']<=h-knobs['bottom']+1,(w,h,target,r,knobs)
                boxes[target]=r
            boost=p.locator('#boost')
            assert min(boxes['#boost']['width'],boxes['#boost']['height'])>=55.9
            assert (boxes['#boost']['x']<p.locator('.telemetry').bounding_box()['x']) is left
            pos=center(boost)
            accepted(p,lambda:cdp.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{**pos,'id':71}]}),True)
            accepted(p,lambda:cdp.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]}),False)
            out.append(dict(view=[w,h],insets=knobs,boostBottom=round(boxes['#boost']['y']+boxes['#boost']['height'],2)))
        if signed:
            for pg in (p,peer):expect(pg.locator('#round-results li')).to_have_count(2,timeout=24000)
            p.wait_for_function('''async()=>{
              const x=await (await fetch('/api/account/me')).json();
              return x.balance===10&&x.recentMatches.length===1&&x.recentMatches[0].coins===10;
            }''',timeout=6500,polling=1000)
            assert peer.request.get(origin+'/api/account/me').status==401
        assert events==['room','start-round'] and peer_events==['room']
        return dict(left=left,signed=signed,positions=out,sameRoom=True,boostPressAndReleaseAck=True,layoutCueInjected=os.getenv('QA_LINK_CUE')=='1')

if __name__=='__main__':
    with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app() as origin:
        print(json.dumps({'chromium':browser.version,'titleLength':32,'runs':[run(browser,origin,l,True) for l in [False,True]]},ensure_ascii=False),flush=True)
