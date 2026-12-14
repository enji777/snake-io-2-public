"""Loopback: keep cached cards and focus, but require a fresh directory read to enter."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app

def check(browser,root,baseline,width):
    with actor(browser,root,1280) as (host,_),actor(browser,root,width) as (guest,requests):
        host.locator('[name=nick]').fill('DirectoryRefreshQA')
        host.locator('#room-access').select_option('open')
        host.locator('#submit').click()
        expect(host.locator('#status')).to_have_text('В сети')
        room=host.locator('#room-code').inner_text()
        guest.locator('#room-directory summary').press('Enter')
        card=guest.locator(f'[data-room-code="{room}"]')
        expect(card).to_contain_text('1/8')
        action=card.locator('.room-card-action')
        if not baseline:
            expect(card).to_have_attribute('data-availability','open')
            expect(action).to_have_text('Открытая · войти')
        card.focus()
        card.evaluate('el=>window.cachedRoomCard=el')
        path=root+'/rooms'
        guest.route(path,lambda route:route.fulfill(status=503,json={'error':'temporarily_unavailable'}))
        # A visible-only event is ignored. Send a park/return pair without
        # moving keyboard focus or waiting for the periodic catalogue read.
        def refresh():
            guest.evaluate('''() => {
              Object.defineProperty(document,'hidden',{configurable:true,value:true});
              document.dispatchEvent(new Event('visibilitychange'));
              delete document.hidden;
              document.dispatchEvent(new Event('visibilitychange'));
            }''')
        refresh()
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
        expect(card).to_have_attribute('data-availability','unconfirmed')
        expect(action).to_be_hidden()
        expect(card).to_contain_text('Доступность не подтверждена')
        expect(card).not_to_contain_text('Открытая · войти')
        expect(card).not_to_contain_text('1/8')
        card.press('Enter')
        assert not requests
        guest.unroute(path)
        guest.route(path,lambda route:route.fulfill(status=503,json={'error':'server_draining'}))
        refresh()
        expect(status).to_have_text('Сервер завершает текущие матчи. Новые раунды пока недоступны.')
        expect(card).to_be_focused()
        expect(card).to_have_attribute('aria-disabled','true')
        expect(card).to_have_attribute('data-availability','unconfirmed')
        expect(action).to_be_hidden()
        expect(card).to_contain_text('Доступность не подтверждена')
        expect(card).not_to_contain_text('Открытая · войти')
        expect(card).not_to_contain_text('1/8')
        card.press('Enter')
        assert not requests
        guest.unroute(path)
        # Re-enable even if the successful response is byte-identical.
        refresh()
        expect(status).to_be_empty()
        expect(card).not_to_have_attribute('aria-disabled','true')
        expect(card).to_have_attribute('data-availability','open')
        expect(action).to_be_visible()
        expect(action).to_have_text('Открытая · войти')
        expect(card).to_contain_text('1/8')
        expect(card).not_to_contain_text('Доступность не подтверждена')
        expect(card).to_be_focused()
        assert card.evaluate('el=>el===window.cachedRoomCard')
        assert not requests
        card.press('Enter')
        expect(guest.locator('#status')).to_have_text('В сети')
        assert requests==['room']
        return {'maintenanceExplained':True,'staleRoomDisabledWithoutLosingFocus':True,'sameResponseReenabledSameCard':True,'explicitJoinOnly':True}

if __name__=='__main__':
    with sync_playwright() as pw,app() as root:
        for engine,key,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
            if key not in os.environ:continue
            with getattr(pw,engine).launch(executable_path=os.environ[key]) as browser:
                print(json.dumps(dict(engine=engine,width=width,**check(browser,root,os.getenv('QA_BASELINE')=='1',width))),flush=True)
