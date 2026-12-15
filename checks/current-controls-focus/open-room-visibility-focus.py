"""A short viewport reveals the changed room access without admitting a seat."""
import os
from playwright.sync_api import expect, sync_playwright
from run import actor, app

with sync_playwright() as pw, app('public-short-lobby-fixture.mjs') as origin:
    for kind,key,normal in [('chromium','CHROMIUM',(568,320)),('webkit','QA_WEBKIT',(844,390))]:
        for width,height in [normal,(320,250)]:
            with getattr(pw,kind).launch(executable_path=os.environ[key]) as browser, actor(browser,origin,width,True) as (page,orders):
                page.set_viewport_size(dict(width=width,height=height))
                access=page.locator('#room-access')
                shortcut=page.locator('#room-listing-make-open')
                if not access.is_visible():
                    page.locator('#arcade-room-jump').tap()
                name=page.locator('#room-name')
                name.fill('Черновик')
                shortcut.evaluate('e=>e.scrollIntoView({block:"start",behavior:"instant"})')
                before=access.bounding_box()
                if width==320:
                    assert before and before['y']<0
                shortcut.tap()
                expect(access).to_have_value('open')
                expect(access).to_be_focused()
                expect(name).to_have_value('Черновик')
                expect(shortcut).to_be_hidden()
                after=access.bounding_box()
                assert after and 0<=after['y']<=height-after['height'],after
                assert not orders
                print(kind,width,height,'visible selection; preserved draft; zero admissions',flush=True)
