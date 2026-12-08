"""Loopback list stays current while a keyboard player keeps a room card focused."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app

def check(browser,root):
    with actor(browser,root,1280) as (host,_),actor(browser,root,390) as (watcher,requests),actor(browser,root,1280) as (guest,_):
        host.locator('[name=nick]').fill('FocusedHost')
        host.locator('#room-access').select_option('open')
        host.locator('#submit').click()
        expect(host.locator('#lobby')).to_be_hidden()
        expect(host.locator('#status')).to_have_text('В сети')
        room=host.locator('#room-code').inner_text()
        watcher.locator('#room-directory summary').press('Enter')
        card=watcher.locator(f'[data-room-code="{room}"]')
        expect(card).to_contain_text('1/8')
        card.focus()
        card.evaluate('e=>window.qaFocusedCard=e')
        guest.locator('#friend-code').fill(room)
        guest.locator('#submit').click()
        expect(host.locator('#waiting-roster-list li')).to_have_count(2)
        expect(card).to_contain_text('2/8',timeout=11500)
        expect(card).to_be_focused()
        assert card.evaluate('e=>window.qaFocusedCard===e')
        for page in [host,guest]:
            page.evaluate("r=>{window.qaControlsExpectedClosedStreams=new Set(['/room/'+r+'/stream']);}",room)
            page.locator('#leave').click()
            expect(page.locator('#lobby')).to_be_visible()
        expect(card).to_have_count(0,timeout=11500)
        expect(watcher.locator('#refresh-room-directory')).to_be_focused()
        assert requests==[]
        return dict(engine=browser.version,unchangedFocusedControl=True,liveOccupancy=True,
                    vanishedRoomReturnsFocusToRefresh=True,onlyRead=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind in os.getenv('QA_ENGINES','chromium,webkit').split(','):
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app() as root:
                rows.append(check(browser,root))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
