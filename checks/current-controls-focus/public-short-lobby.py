"""Public beta release entry geometry, including the actual caution on storage."""
from os import environ
from playwright.sync_api import expect, sync_playwright
from run import actor, app

with sync_playwright() as pw, app('public-short-lobby-fixture.mjs') as origin:
    for kind,key in [('chromium','CHROMIUM'),('webkit','QA_WEBKIT')]:
        with getattr(pw,kind).launch(executable_path=environ[key]) as browser:
            for width,height in [(320,430),(390,430),(390,844),(568,320),(844,390)]:
                with actor(browser,origin,width,True) as (page,events):
                    page.set_viewport_size(dict(width=width,height=height))
                    rooms=page.locator('#room-directory>summary')
                    warning=page.locator('#temporary-accounts')
                    swap=page.locator('#arcade-arena-swap')
                    expect(warning).to_contain_text('сбрасываются при перезапуске')
                    expect(warning).to_contain_text('Не используй свой обычный пароль')
                    expect(warning).to_be_visible()
                    if height<500:
                        expect(page.locator('.arcade-art')).to_be_hidden()
                    else:
                        expect(page.locator('.arcade-art')).to_be_visible()
                    for value in ('night','ice'):
                        expect(page.locator('#arcade-hero')).to_have_attribute('data-arena',value)
                        for target in (warning,page.locator('#quick'),swap,rooms):
                            rect=target.bounding_box()
                            assert rect and rect['y']>=0 and rect['y']+rect['height']<=height+0.5,(kind,width,height,value,rect)
                            if target is not warning:assert rect['height']>=44
                        assert page.evaluate('document.documentElement.scrollWidth===innerWidth')
                        if value=='night':swap.tap()
                    assert not events
                    if height<500:
                        rect=rooms.bounding_box()
                        with page.expect_response(lambda r:r.url==origin+'/rooms' and r.status==200):
                            page.touchscreen.tap(rect['x']+rect['width']/2,rect['y']+rect['height']/2)
                        expect(page.locator('#room-directory')).to_have_attribute('open','')
                        assert not events
                    print(kind,width,height,'both arena menus, warning and entry buttons in first view',flush=True)
