"""Actual Chromium CDP safe-area witness for the Classic host dialog."""
import json
import os
from playwright.sync_api import expect, sync_playwright
from run import app, actor


def check(browser,origin,report_only=False):
    with actor(browser,origin,390,True) as (page,events):
        session=page.context.new_cdp_session(page)
        def size(w,h,wide):
            shape=dict(top=0,bottom=21,left=44,right=47) if wide else dict(top=47,bottom=34,left=0,right=0)
            session.send('Emulation.setDeviceMetricsOverride',{'width':w,'height':h,'deviceScaleFactor':2,'mobile':True,
               'screenWidth':w,'screenHeight':h,'screenOrientation':{'type':'landscapePrimary' if wide else 'portraitPrimary','angle':90 if wide else 0}})
            session.send('Emulation.setSafeAreaInsetsOverride',{'insets':shape})
            page.wait_for_function('([w,h])=>innerWidth===w&&innerHeight===h',arg=[w,h])
            return shape
        page.locator('#shell-classic-button').tap()
        dialog=page.locator('#shell-classic')
        close=page.locator('[data-shell-close="shell-classic"]')
        expect(dialog).to_be_visible()
        frame=page.locator('#shell-classic-frame')
        expect(frame).to_have_attribute('src','/offline?embed=1')
        observed=[]
        for w,h,wide in ((390,844,False),(527,318,True),(320,480,False),(844,390,True)):
            inset=size(w,h,wide)
            def in_safe_rect(loc):
                r=loc.bounding_box()
                return bool(r and r['x']>=inset['left']-1 and r['y']>=inset['top']-1 and
                    r['x']+r['width']<=w-inset['right']+1 and r['y']+r['height']<=h-inset['bottom']+1)
            ok=in_safe_rect(dialog) and in_safe_rect(close)
            observed.append({'width':w,'height':h,'safeDialogAndClose':ok})
            if not report_only:
                assert ok,(w,h,inset,dialog.bounding_box(),close.bounding_box())
                assert close.bounding_box()['height']>=44
        if not report_only:
            inset=size(320,480,False)
            page.evaluate("document.documentElement.style.fontSize='200%'")
            rect=close.bounding_box()
            assert rect and rect['x']>=inset['left']-1 and rect['x']+rect['width']<=321,(rect,inset)
            assert rect['y']>=inset['top']-1 and rect['y']+rect['height']<=480-inset['bottom']+1,(rect,inset)
            close.tap()
            expect(dialog).to_be_hidden()
            expect(page.locator('#shell-classic-button')).to_be_focused()
            expect(frame).not_to_have_attribute('src','/offline?embed=1')
            assert not events
        return observed


if __name__=='__main__':
    with app() as origin,sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),
            args=['--no-proxy-server','--disable-dev-shm-usage'])
        records=check(browser,origin,os.getenv('QA_REPORT_ONLY')=='1')
        print(json.dumps({'chromium':browser.version,'layouts':records,'physicalDevice':False}))
        browser.close()
