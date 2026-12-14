"""A cancelled future seat does not touch the live roster and becomes reusable."""
import json,os
from contextlib import ExitStack
from playwright.sync_api import expect,sync_playwright
from run import actor,app,result_list

def launch_round(p,number,expected_seats):
    expect(p.locator('#round-start-roster-note')).to_have_text(
        f'Подключены: {expected_seats} из {expected_seats}.',timeout=6500
    )
    with p.expect_response(lambda r:r.url.endswith('/start-round')) as reply:
        p.locator('#round-start').click()
    assert reply.value.status==200,(number,reply.value.status,reply.value.json().get('error'))
    p.wait_for_function("() => qaControls.frame?.phase==='active'")
    assert reply.value.json()['round']['number']==number

def check(browser,root):
    with ExitStack() as stack:
        setups=[stack.enter_context(actor(browser,root,w)) for w in [1280,1280,390,390]]
        (host,host_events),(peer,_),(leaving,leaving_events),(replacement,replacement_events)=setups
        for p,name in zip([host,peer,leaving,replacement],['SeatHost','SeatPeer','GoneNext','NewNext']):
            p.locator('#room-nickname').fill(name)
        host.locator('#room-access').select_option('open')
        host.locator('#submit').click()
        expect(host.locator('#lobby')).to_be_hidden()
        expect(host.locator('#status')).to_have_text('В сети')
        room=host.locator('#room-code').inner_text()
        peer.locator('#friend-code').fill(room)
        peer.locator('#submit').click()
        expect(peer.locator('#lobby')).to_be_hidden()
        expect(peer.locator('#status')).to_have_text('В сети')
        expect(host.locator('#waiting-roster-list li')).to_have_count(2)
        launch_round(host,1,2)
        for p in [leaving,replacement]:
            p.locator('#room-directory summary').press('Enter')
        def card(p):return p.locator(f'[data-room-code="{room}"]')
        expect(card(leaving)).to_contain_text('На следующий раунд')
        card(leaving).click()
        queued_note=leaving.locator('#queued-next-round')
        expect(queued_note).to_be_visible()
        saved=leaving.evaluate("sessionStorage.getItem('snake.resume.v1')")
        leaving.evaluate("()=>{Object.defineProperty(navigator,'onLine',{configurable:true,value:false});window.dispatchEvent(new Event('offline'));}")
        expect(queued_note).to_contain_text('Проверим место после восстановления связи.',timeout=900)
        expect(leaving.locator('#overlay-text')).not_to_have_text('Ты в очереди на следующий раунд')
        leaving.evaluate("()=>{delete navigator.onLine;window.dispatchEvent(new Event('online'));}")
        expect(queued_note).to_contain_text('Место за тобой.',timeout=2500)
        assert leaving.evaluate("sessionStorage.getItem('snake.resume.v1')")==saved
        replacement.locator('#refresh-room-directory').click()
        expect(card(replacement)).to_contain_text('3/3')
        expect(card(replacement)).to_contain_text('Мест нет',timeout=2000)
        expect(card(replacement)).to_have_attribute('aria-disabled','true')
        leaving.evaluate("r=>{window.qaControlsExpectedClosedStreams=new Set(['/room/'+r+'/stream']);}",room)
        with leaving.expect_response(lambda r:r.url.endswith('/leave')) as gone:
            leaving.locator('#leave').click()
        assert gone.value.status==200
        expect(leaving.locator('#lobby')).to_be_visible()
        expect(queued_note).to_have_attribute('hidden','')
        expect(queued_note).to_be_empty()
        replacement.locator('#refresh-room-directory').click()
        expect(card(replacement)).to_contain_text('2/3')
        assert host.evaluate('qaControls.frame.phase')=='active',host.evaluate('qaControls.frame.phase')
        expect(card(replacement)).to_contain_text('На следующий раунд')
        expect(card(replacement)).to_be_enabled()
        card(replacement).click()
        expect(replacement.locator('#queued-next-round')).to_be_visible()
        for p in [host,peer]:expect(p.locator('#round-results li')).to_have_count(2,timeout=19000)
        assert result_list(host)==result_list(peer)
        expect(host.locator('#result-context')).to_contain_text('Время вышло')
        assert not any('GoneNext' in x or 'NewNext' in x for x in result_list(host))
        launch_round(host,2,3)
        expect(replacement.locator('#queued-next-round')).to_be_hidden()
        for p in [host,peer,replacement]:expect(p.locator('#round-results li')).to_have_count(3,timeout=19000)
        assert result_list(host)==result_list(peer)==result_list(replacement)
        expect(host.locator('#result-context')).to_contain_text('Время вышло')
        assert any('NewNext' in x for x in result_list(host)) and not any('GoneNext' in x for x in result_list(host))
        assert leaving_events==['room','leave'] and replacement_events==['room'] and host_events==['room','start-round','start-round']
        return dict(engine=browser.version,fullRoomExplicit=True,releasedBeforeFinal=True,sameFinals=True,replacementOnlyInNextRoster=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind in os.getenv('QA_ENGINES','chromium,webkit').split(','):
            path=os.environ.get('CHROMIUM' if kind=='chromium' else 'QA_WEBKIT')
            opts={'executable_path':path} if path else {}
            with getattr(pw,kind).launch(**opts) as browser,app('queue-seat-reuse-fixture.mjs') as root:
                rows.append(check(browser,root))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
