"""When a room starts between listing and click, recover without replaying admission."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app

def check(browser,root):
    with actor(browser,root,1280) as (host,_),actor(browser,root,390) as (player,events):
        host.locator('[name=nick]').fill('StaleHost')
        host.locator('#room-access').select_option('open')
        host.locator('#submit').click()
        expect(host.locator('#lobby')).to_be_hidden()
        expect(host.locator('#status')).to_have_text('В сети')
        room=host.locator('#room-code').inner_text()
        player.locator('#room-directory summary').press('Enter')
        card=player.locator(f'[data-room-code="{room}"]')
        expect(card).to_contain_text('Открытая · войти')
        card.focus()
        host.locator('#round-start').click()
        host.wait_for_function("()=>qaControls.frame?.phase==='active'")
        assert 'Открытая' in card.inner_text()
        with player.expect_response(lambda r:r.url.endswith('/room') and r.request.method=='POST') as failed:
            card.press('Enter')
        assert failed.value.status==409 and failed.value.json()=={'error':'round_in_progress'}
        expect(player.locator('#lobby-status')).to_have_text('Раунд уже начался. Если есть место, выбери «На следующий раунд» в списке комнат.')
        expect(player.locator('#room-directory-admission')).to_have_text('Раунд уже начался. Если есть место, выбери «На следующий раунд» в списке комнат.')
        expect(player.locator('#room-directory-admission')).to_be_visible()
        expect(card).to_contain_text('На следующий раунд',timeout=2000)
        expect(card).to_be_focused()
        assert events==['room']
        with player.expect_response(lambda r:r.url.endswith('/room') and r.request.method=='POST') as reserved:
            card.press('Enter')
        assert reserved.value.status==201 and reserved.value.request.post_data_json['nextRound'] is True
        expect(player.locator('#queued-next-round')).to_be_visible()
        expect(player.locator('#boost')).to_be_disabled()
        assert events==['room','room']
        return dict(engine=browser.version,freshCard=True,retainedFocus=True,noAutoAdmission=True,queuedOnExplicitRetry=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind in os.getenv('QA_ENGINES','chromium,webkit').split(','):
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app('room-next-fixture.mjs') as root:
                rows.append(check(browser,root))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
