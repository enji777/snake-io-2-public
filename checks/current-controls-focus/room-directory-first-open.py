"""A freshly empty catalogue can prepare a visible room, without creating it."""
import os
from playwright.sync_api import expect, sync_playwright
from run import actor, app

with sync_playwright() as pw:
    for kind,key,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
        with getattr(pw,kind).launch(executable_path=os.environ[key]) as browser, app() as origin:
            with actor(browser,origin,width,True) as (first,events),actor(browser,origin,1280) as (peer,peer_events):
                summary=first.locator('#room-directory summary')
                button=first.locator('#room-directory-empty-open')
                first.route(origin+'/rooms',lambda r:r.fulfill(status=503,json={'error':'temporarily_unavailable'}))
                summary.tap()
                expect(first.locator('#room-directory-status')).to_contain_text('Не удалось загрузить список')
                expect(button).to_be_hidden()
                first.unroute(origin+'/rooms')
                first.locator('#refresh-room-directory').tap()
                expect(button).to_be_visible(timeout=5000)
                assert button.bounding_box()['height']>=44
                assert first.evaluate('document.documentElement.scrollWidth===innerWidth')
                name=first.locator('#room-name')
                name.fill('Стартовая')
                mode=first.locator('#room-mode')
                mode.select_option('training')
                assert not events and first.locator('#room-access').input_value()=='code'
                button.tap()
                mode=first.locator('#room-mode')
                access=first.locator('#room-access')
                expect(mode).to_have_value('timed')
                expect(access).to_have_value('open')
                expect(access).to_be_focused()
                expect(name).to_have_value('Стартовая')
                assert not events
                first.locator('#submit').tap()
                expect(first.locator('#status')).to_have_text('В сети')
                assert events==['room']
                room=first.locator('#room-code').inner_text()
                peer.locator('#room-directory summary').press('Enter')
                expect(peer.locator('#room-directory-empty-open')).to_be_hidden()
                row=peer.locator(f'[data-room-code="{room}"]')
                expect(row).to_contain_text('Стартовая')
                expect(row.locator('.room-card-action')).to_have_text('Открытая · войти')
                row.press('Enter')
                expect(peer.locator('#status')).to_have_text('В сети')
                expect(first.locator('#waiting-roster-list li')).to_have_count(2)
                assert peer_events==['room']
                print(kind,width,'verified empty/failure distinction, intentional creation, visible join',flush=True)
