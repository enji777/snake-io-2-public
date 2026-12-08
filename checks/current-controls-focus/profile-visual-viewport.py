"""Chromium layout with a driven visual viewport. Does not emulate a hardware keyboard."""
import json
import os
from playwright.sync_api import expect, sync_playwright
from run import app, actor


def check(browser,origin,report=False):
    with actor(browser,origin,390,True) as (page,events):
        session=page.context.new_cdp_session(page)
        session.send('Emulation.setDeviceMetricsOverride',{'width':390,'height':844,'deviceScaleFactor':2,'mobile':True})
        session.send('Emulation.setSafeAreaInsetsOverride',{'insets':{'top':47,'bottom':28,'left':0,'right':0}})
        page.add_init_script('''
          const real=window.visualViewport;
          const driven=new EventTarget();
          window.qaViewport={height:null,top:0,scale:1,drive(height,top,scale=1){
            this.height=height;this.top=top;this.scale=scale;driven.dispatchEvent(new Event('resize'));
          }};
          Object.defineProperties(driven,{
            height:{get:()=>qaViewport.height??real.height},offsetTop:{get:()=>qaViewport.top},scale:{get:()=>qaViewport.scale}
          });
          Object.defineProperty(window,'visualViewport',{get:()=>driven,configurable:true});
        ''')
        page.reload(wait_until='domcontentloaded')
        page.locator('#shell-account-button').tap()
        profile=page.locator('#shell-profile')
        closer=page.locator('[data-shell-close="shell-profile"]')
        expect(profile).to_be_visible()
        frame=page.frame_locator('#shell-profile-frame')
        user=frame.locator('#auth input[name=username]')
        password=frame.locator('#auth input[name=password]')
        user.fill('ViewportFixture')
        password.focus()
        page.evaluate('qaViewport.drive(330,45)')
        page.wait_for_timeout(100)
        reflow=profile.bounding_box()
        button=closer.bounding_box()
        assert reflow and button
        geometry=reflow['y']>=45 and reflow['y']+reflow['height']<=375 and button['y']+button['height']<=375
        if not report:
            assert geometry,(reflow,button)
            expect(password).to_be_focused()
            expect(user).to_have_value('ViewportFixture')
            page.evaluate('qaViewport.drive(null,0)')
            page.wait_for_function('document.getElementById("shell-profile").getBoundingClientRect().height>500')
            expect(user).to_have_value('ViewportFixture')
            page.evaluate('qaViewport.drive(265,30,1.5)')
            page.wait_for_timeout(100)
            assert profile.bounding_box()['height']>500, 'pinch zoom should not be treated as the keyboard'
            page.evaluate('qaViewport.drive(null,0)')
            closer.tap()
            expect(page.locator('#shell-account-button')).to_be_focused()
            assert not events
        return {'visibleBoundsRespected': geometry,'viewportDriver':'synthetic resize and offset',
                'realHardwareKeyboard':False,'chromium':browser.version}


if __name__=='__main__':
    with app() as origin,sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),
            args=['--no-proxy-server','--disable-dev-shm-usage'])
        print(json.dumps(check(browser,origin,os.getenv('QA_REPORT_ONLY')=='1')))
        browser.close()
