"""Public beta loopback: a touch expansion reveals the first actual open room."""
import os
from playwright.sync_api import expect, sync_playwright
from run import actor, app

with sync_playwright() as pw, app('public-short-lobby-fixture.mjs') as origin:
    for kind,key,width,height in [('chromium','CHROMIUM',568,320),('webkit','QA_WEBKIT',844,390)]:
        with getattr(pw,kind).launch(executable_path=os.environ[key]) as browser,              actor(browser,origin,1280) as (host,host_ops),              actor(browser,origin,width,True) as (guest,guest_ops):
            host.locator('#room-nickname').fill('LandscapeHost')
            host.locator('#room-name').fill('Комната для друга')
            host.locator('#room-access').select_option('open')
            host.locator('#submit').click()
            expect(host.locator('#status')).to_have_text('В сети')
            room=host.locator('#room-code').inner_text()
            guest.set_viewport_size(dict(width=width,height=height))
            guest.reload(wait_until='domcontentloaded')
            directory=guest.locator('#room-directory')
            summary=directory.locator('summary')
            # Programmatic reopening and automatic refresh must not scroll.
            directory.evaluate("e=>e.open=true")
            expect(guest.locator(f'[data-room-code="{room}"]')).to_be_visible()
            assert guest.evaluate('scrollY')==0
            directory.evaluate("e=>e.open=false")
            guest.wait_for_function("() => !document.querySelector('#room-directory').open")
            guest.reload(wait_until='domcontentloaded')
            assert guest.evaluate('scrollY')==0
            rect=summary.bounding_box()
            assert rect and rect['y']+rect['height']<=height+0.5
            guest.touchscreen.tap(rect['x']+rect['width']/2,rect['y']+rect['height']/2)
            card=guest.locator(f'[data-room-code="{room}"]')
            expect(card).to_contain_text('Комната для друга')
            guest.evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))")
            pos=card.bounding_box()
            assert guest.evaluate('scrollY')>0, 'opening left all room cards below the short viewport'
            assert pos and pos['y']>=0 and pos['y']+pos['height']<=height+0.5,pos
            x,y=pos['x']+pos['width']/2,pos['y']+pos['height']/2
            assert guest.evaluate("([x,y])=>Boolean(document.elementFromPoint(x,y).closest('[data-room-code]'))",[x,y])
            guest.touchscreen.tap(x,y)
            expect(guest.locator('#status')).to_have_text('В сети')
            expect(guest.locator('#room-code')).to_have_text(room)
            assert host_ops==guest_ops==['room']
            print(kind,width,height,'direct touch tap exposed and joined same open room',flush=True)
