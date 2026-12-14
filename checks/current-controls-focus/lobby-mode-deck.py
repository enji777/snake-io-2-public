"""Loopback: playable room discovery, training/classic entries and responsive deck."""
from os import environ
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from run import actor, app

with sync_playwright() as pw, app() as origin:
    for kind,key in [('chromium','CHROMIUM'),('webkit','QA_WEBKIT')]:
        with getattr(pw,kind).launch(executable_path=environ[key]) as browser:
            with actor(browser,origin,1280) as (host,host_ops):
                host.locator('#room-nickname').fill('VisibleHost')
                host.locator('#room-name').fill('Ледяной маяк')
                host.locator('#room-access').select_option('open')
                host.locator('#submit').click()
                expect(host.locator('#status')).to_have_text('В сети')
                room=host.locator('#room-code').inner_text()
                for w,h in [(320,568),(390,844),(1280,844)]:
                    with actor(browser,origin,w,touch=w<500) as (page,events):
                        page.set_viewport_size(dict(width=w,height=h))
                        page.set_default_timeout(5000)
                        directory=page.locator('#room-directory')
                        summary=directory.locator('summary')
                        training=page.locator('#solo')
                        classic=page.locator('#shell-classic-button')
                        whole=page.locator('.arcade-tiles')
                        for control in (summary,training,classic):
                            expect(control).to_be_visible()
                            assert control.bounding_box()['height']>=44
                        # Room discovery: originally closed, in first phone viewport,
                        # and never starts a match just by opening the list.
                        assert page.evaluate("performance.getEntriesByName(location.origin+'/rooms').length")==0
                        a,b=summary.bounding_box(),whole.bounding_box()
                        assert abs(a['width']-b['width'])<1 and a['y']+a['height']<=h,(kind,w,a,b)
                        assert page.evaluate('document.documentElement.scrollWidth')==w
                        with page.expect_response(lambda r:r.url==origin+'/rooms' and r.status==200):
                            if w<500: page.touchscreen.tap(a['x']+a['width']/2,a['y']+a['height']/2)
                            else:
                                summary.focus()
                                page.keyboard.press('Enter')
                        expect(directory).to_have_attribute('open','')
                        row=page.locator(f'[data-room-code="{room}"]')
                        expect(row).to_contain_text('Ледяной маяк')
                        expect(page.locator('#room-directory-create')).to_be_visible()
                        expect(page.locator('#room-directory-code')).to_be_visible()
                        assert not events
                        summary.click()
                        if environ.get('QA_OUT'):
                            whole.screenshot(path=Path(environ['QA_OUT'])/f'deck-{kind}-{w}.png')
                        classic.click()
                        expect(page.locator('#shell-classic')).to_be_visible()
                        page.locator('[data-shell-close="shell-classic"]').click()
                        expect(classic).to_be_focused()
                        if w==320:
                            # End at a real room joined from its row without code,
                            # after verifying that browsing created no seats.
                            summary.click()
                            expect(row).to_be_visible()
                            row.click()
                            expect(page.locator('#status')).to_have_text('В сети')
                            expect(host.locator('#waiting-roster-list li')).to_have_count(2)
                            assert events==['room']
                        print(kind,w,'OK',flush=True)
