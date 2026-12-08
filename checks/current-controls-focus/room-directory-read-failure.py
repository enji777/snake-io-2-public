"""Loopback: keep cached cards and focus, but require a fresh directory read to enter."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app

def check(browser,root,baseline):
    with actor(browser,root,1280) as (host,_),actor(browser,root,390) as (guest,requests):
        host.locator('[name=nick]').fill('DirectoryRefreshQA')
        host.locator('#room-access').select_option('open')
        host.locator('#submit').click()
        expect(host.locator('#status')).to_have_text('В сети')
        room=host.locator('#room-code').inner_text()
        guest.locator('#room-directory summary').press('Enter')
        card=guest.locator(f'[data-room-code="{room}"]')
        expect(card).to_contain_text('1/8')
        card.focus()
        card.evaluate('el=>window.cachedRoomCard=el')
        path=root+'/rooms'
        guest.route(path,lambda route:route.fulfill(status=503,json={'error':'temporarily_unavailable'}))
        # Trigger a normal visible-page refresh without moving keyboard focus.
        guest.evaluate('document.dispatchEvent(new Event("visibilitychange"))')
        status=guest.locator('#room-directory-status')
        expect(status).to_contain_text('Не удалось загрузить список')
        assert guest.locator('#room-directory-rows').get_attribute('aria-busy') is None
        expect(card).to_be_focused()
        assert card.evaluate('el=>el===window.cachedRoomCard')
        if baseline:
            card.press('Enter')
            expect(guest.locator('#status')).to_have_text('В сети')
            assert requests==['room']
            return {'staleRoomStillSubmittedJoin':True}
        expect(card).to_have_attribute('aria-disabled','true')
        card.press('Enter')
        assert not requests
        guest.unroute(path)
        guest.route(path,lambda route:route.fulfill(status=503,json={'error':'server_draining'}))
        guest.evaluate('document.dispatchEvent(new Event("visibilitychange"))')
        expect(status).to_have_text('Сервер завершает текущие матчи. Новые раунды пока недоступны.')
        expect(card).to_be_focused()
        expect(card).to_have_attribute('aria-disabled','true')
        card.press('Enter')
        assert not requests
        guest.unroute(path)
        # Re-enable even if the successful response is byte-identical.
        guest.evaluate('document.dispatchEvent(new Event("visibilitychange"))')
        expect(status).to_be_empty()
        expect(card).not_to_have_attribute('aria-disabled','true')
        expect(card).to_be_focused()
        assert card.evaluate('el=>el===window.cachedRoomCard')
        assert not requests
        card.press('Enter')
        expect(guest.locator('#status')).to_have_text('В сети')
        assert requests==['room']
        return {'maintenanceExplained':True,'staleRoomDisabledWithoutLosingFocus':True,'sameResponseReenabledSameCard':True,'explicitJoinOnly':True}

if __name__=='__main__':
    with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app() as root:
        print(json.dumps(check(browser,root,os.getenv('QA_BASELINE')=='1')),flush=True)
