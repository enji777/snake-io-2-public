"""Reopen keeps a cached room visible but non-actionable until a fresh response."""
import os
from playwright.sync_api import expect,sync_playwright
from run import actor,app
with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app() as origin:
    with actor(browser,origin,1280) as (host,_),actor(browser,origin,320,True) as (guest,ops):
        guest.add_init_script("""(()=>{const original=window.setInterval;
          window.setInterval=function(fn,ms,...args){
            return ms===8000&&String(fn).includes('refreshDirectory')?0:original.call(this,fn,ms,...args);
          };
        })();""")
        guest.reload(wait_until='domcontentloaded')
        host.locator('#room-access').select_option('open')
        host.locator('#submit').click()
        expect(host.locator('#status')).to_have_text('В сети')
        room=host.locator('#room-code').inner_text()
        summary=guest.locator('#room-directory summary')
        summary.tap()
        card=guest.locator(f'[data-room-code="{room}"]')
        expect(card).to_be_enabled()
        card.evaluate('el=>window.cachedRoomCard=el')
        summary.tap()
        expect(card).to_be_hidden()
        pending=[]
        guest.route(origin+'/rooms',lambda route:pending.append(route))
        with guest.expect_request(origin+'/rooms'):summary.tap()
        assert card.get_attribute('aria-disabled')=='true'
        card.press('Enter')
        assert ops==[]
        pending.pop(0).continue_()
        expect(card).to_be_enabled()
        assert guest.evaluate('document.activeElement===window.cachedRoomCard')
        guest.unroute(origin+'/rooms')
        guest.locator('#room-directory-code').tap()
        expect(guest.locator('#friend-code')).to_be_focused()
        assert ops==[]
        guest.locator('#friend-code').fill(room)
        summary.tap()
        guest.locator('#room-directory-create').tap()
        expect(guest.locator('#room-mode')).to_be_focused()
        expect(guest.locator('#friend-code')).to_have_value('')
        assert ops==[]
print('320px: cached card blocked, same focus after read, both editor routes without admission')
