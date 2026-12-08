"""Small browser matrix: arcade actions remain connected to the genuine game."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app
with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app('room-directory-fixture.mjs') as origin:
    with actor(browser,origin,1280) as (host,host_ops):
        host.locator('#room-nickname').fill('RebuildHost')
        host.locator('#room-access').select_option('open')
        host.locator('#submit').click()
        expect(host.locator('#status')).to_have_text('В сети')
        room=host.locator('#room-code').inner_text()
        results=[]
        for width,height in [(320,568),(390,844),(1280,800)]:
            with actor(browser,origin,width,width!=1280) as (visitor,ops):
                visitor.set_viewport_size(dict(width=width,height=height))
                expect(visitor.locator('#title')).to_have_text('Ночной биом')
                expect(visitor.locator('#arcade-profile')).to_be_visible()
                assert visitor.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
                if width==390 and os.getenv('ARCADE_SHOT'):visitor.screenshot(path=os.environ['ARCADE_SHOT'])
                profile=visitor.locator('#arcade-skins')
                profile.click()
                expect(visitor.locator('#shell-profile')).to_be_visible()
                visitor.locator('[data-shell-close="shell-profile"]').click()
                expect(profile).to_be_focused()
                visitor.evaluate('scrollTo(0,0)')
                summary=visitor.locator('#room-directory summary')
                assert summary.bounding_box()['y']+summary.bounding_box()['height']<=height
                summary.click()
                card=visitor.locator(f'[data-room-code="{room}"]')
                expect(card).to_be_enabled()
                pos=card.bounding_box()
                assert pos['y']+pos['height']<=height,(width,pos)
                if width!=1280:visitor.touchscreen.tap(pos['x']+pos['width']/2,pos['y']+pos['height']/2)
                else:card.click()
                expect(visitor.locator('#room-code')).to_have_text(room)
                assert ops==['room']
                results.append(dict(width=width, visibleRooms=True, profileReturnsFocus=True, sameSeat=True))
        print(json.dumps(results))
