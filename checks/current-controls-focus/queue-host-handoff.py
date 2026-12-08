"""A future entrant can run their next round if the prior host leaves."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app,result_list

def check(browser,root):
    with actor(browser,root,1280) as (owner,owner_ops),actor(browser,root,390) as (late,late_ops):
        owner.locator('#room-nickname').fill('LeavingHost')
        owner.locator('#room-access').select_option('open')
        owner.locator('#submit').click()
        expect(owner.locator('#lobby')).to_be_hidden()
        expect(owner.locator('#status')).to_have_text('В сети')
        room=owner.locator('#room-code').inner_text()
        owner.locator('#round-start').click()
        owner.wait_for_function("() => qaControls.frame?.phase==='active'")
        assert owner.evaluate('qaControls.frame.self.alive')
        late.locator('#room-nickname').fill('NextHost')
        late.locator('#room-directory summary').press('Enter')
        card=late.locator(f'[data-room-code="{room}"]')
        expect(card).to_contain_text('На следующий раунд')
        card.press('Enter')
        expect(late.locator('#queued-next-round')).to_be_visible()
        expect(late.locator('#round-start')).to_be_hidden()
        seat=late.evaluate("sessionStorage.getItem('snake.resume.v1')")
        owner.evaluate("r=>{window.qaControlsExpectedClosedStreams=new Set(['/room/'+r+'/stream']);}",room)
        owner.locator('#leave').click()
        expect(owner.locator('#leave-confirm')).to_be_visible()
        with owner.expect_response(lambda r:r.url.endswith('/leave') and r.request.method=='POST') as left:
            owner.locator('#leave-accept').click()
        assert left.value.status==200
        expect(owner.locator('#lobby')).to_be_visible()
        expect(late.locator('#round-start')).to_be_visible(timeout=13000)
        expect(late.locator('#round-start')).to_be_enabled(timeout=13000)
        expect(late.locator('#queued-next-round')).to_have_text('Теперь ты хозяин комнаты. Можешь начать следующий раунд.')
        expect(late.locator('#round-start')).to_have_text('Начать раунд')
        expect(late.locator('#round-results')).to_be_hidden()
        with late.expect_response(lambda r:r.url.endswith('/start-round') and r.request.method=='POST') as started:
            late.locator('#round-start').press('Enter')
        assert started.value.status==200 and started.value.json()['round']['number']==2
        expect(late.locator('#queued-next-round')).to_be_hidden()
        expect(late.locator('#boost')).to_be_enabled()
        expect(late.locator('#round-results li')).to_have_count(1,timeout=14000)
        assert any('NextHost' in x for x in result_list(late))
        assert not any('LeavingHost' in x for x in result_list(late))
        assert late.evaluate("sessionStorage.getItem('snake.resume.v1')")==seat
        assert owner_ops==['room','start-round','leave'] and late_ops==['room','start-round']
        return dict(engine=browser.version,handoffMessage=True,startedSecondRound=True,sameSeat=True,noPriorFinal=True)
if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind in os.getenv('QA_ENGINES','chromium,webkit').split(','):
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app('room-next-fixture.mjs') as root:
                rows.append(check(browser,root))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
