"""A fresh catalogue replaces a focused empty-list shortcut without losing usable focus."""
import os
from playwright.sync_api import expect, sync_playwright
from run import actor, app

with sync_playwright() as pw:
    for kind,key in [('chromium','CHROMIUM'),('webkit','QA_WEBKIT')]:
        with app('public-short-lobby-fixture.mjs') as origin, getattr(pw,kind).launch(executable_path=os.environ[key]) as browser, actor(browser,origin,1280) as (host,host_orders), actor(browser,origin,320,True) as (guest,guest_orders):
            guest.set_viewport_size(dict(width=320,height=250))
            guest.locator('#room-directory summary').press('Enter')
            empty=guest.locator('#room-directory-empty-open')
            expect(empty).to_be_visible()
            empty.focus()
            expect(empty).to_be_focused()
            empty.evaluate('e=>e.scrollIntoView({block:"start",behavior:"instant"})')
            old=guest.locator('#room-directory summary').bounding_box()
            assert old and old['y']<0,old
            host.locator('#room-name').fill('Новая открытая')
            host.locator('#room-access').select_option('open')
            host.locator('#submit').click()
            expect(host.locator('#status')).to_have_text('В сети')
            room=host.locator('#room-code').inner_text()
            expect(guest.locator(f'[data-room-code="{room}"]')).to_be_visible(timeout=10500)
            expect(empty).to_be_hidden()
            focus=guest.evaluate("""()=>{const el=document.activeElement,r=el.getBoundingClientRect();return [el.id,el.tagName,r.top,r.bottom,innerHeight]}""")
            print(kind,focus,flush=True)
            assert focus[0]=='room-filter-summary' and 0<=focus[2]<focus[3]<=focus[4],focus
            guest.keyboard.press('Enter')
            expect(guest.locator('#room-filter-options')).to_be_visible()
            assert host_orders==['room'] and not guest_orders
