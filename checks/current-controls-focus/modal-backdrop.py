"""Real window interactions: only a complete backdrop gesture dismisses a modal."""
import json
import os
from playwright.sync_api import sync_playwright,expect
from run import actor,app

def check(browser,origin,width):
    with actor(browser,origin,width) as (page,events):
        opener=page.locator('#shell-account-button')
        dialog=page.locator('#shell-profile')
        opener.click()
        form=page.frame_locator('#shell-profile-frame').locator('#auth [name=username]')
        form.fill('DraftPilot')
        box=dialog.bounding_box()
        header=dialog.locator('h2').bounding_box()
        outside=(2,box['y']+100)
        page.mouse.move(header['x']+8,header['y']+8)
        page.mouse.down()
        page.mouse.move(*outside,steps=6)
        page.mouse.up()
        expect(dialog).to_be_visible(timeout=500)
        expect(form).to_have_value('DraftPilot')
        page.mouse.click(*outside)
        expect(dialog).to_be_hidden()
        page.wait_for_function("()=>!document.querySelector('#shell-profile-frame').hasAttribute('src')")
        expect(opener).to_be_focused()
        opener.click()
        form.fill('SecondDraft')
        form.press('Escape')
        expect(dialog).to_be_hidden()
        expect(opener).to_be_focused()
        assert events==[]
        return {'engine':browser.version,'width':width,'insideToOutsideDragKeepsDraft':True,'backdropAndEscapeClose':True}

def check_touch(browser,origin):
    with actor(browser,origin,320,touch=True) as (page,events):
        opener=page.locator('#shell-account-button')
        dialog=page.locator('#shell-profile')
        opener.tap()
        form=page.frame_locator('#shell-profile-frame').locator('#auth [name=username]')
        form.fill('TouchDraft')
        expect(form).to_have_value('TouchDraft')
        box=dialog.bounding_box()
        page.touchscreen.tap(2,int(box['y']+100))
        expect(dialog).to_be_hidden()
        page.wait_for_function("()=>!document.querySelector('#shell-profile-frame').hasAttribute('src')")
        assert events==[]
        return {'engine':browser.version,'width':320,'emulatedTouchBackdropCloses':True}

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,width in [('chromium',390),('webkit',768)]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app() as origin:
                rows.append(check(browser,origin,width))
                if kind=='chromium':rows.append(check_touch(browser,origin))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
