"""Final explains a new Quick search vs a same-room host restart."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app,join
with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app('room-directory-fixture.mjs') as root:
    with actor(browser,root,320,True) as (p,ops),actor(browser,root,1280) as (other,other_ops):
        p.locator('#quick').tap()
        expect(p.locator('#status')).to_have_text('В сети')
        other.locator('#quick').click()
        expect(p.locator('#round-results li')).to_have_count(2,timeout=12500)
        expect(other.locator('#round-results li')).to_have_count(2)
        expect(p.locator('#result-replay')).to_have_text('Начнётся новый поиск. Соперник может быть другим.')
        assert ops==other_ops==['room']
        old=p.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1')).room")
        p.evaluate("code=>{window.qaControlsExpectedClosedStreams=new Set(['/room/'+code+'/stream']);}",old)
        p.locator('#round-start').tap()
        p.wait_for_function("(old) => {const raw=sessionStorage.getItem('snake.resume.v1');return raw&&JSON.parse(raw).room!==old}",arg=old)
        expect(p.locator('#result-replay')).to_be_hidden()
        assert ops.count('room')==2 and other_ops==['room']
    with actor(browser,root,320,True) as (host,ho),actor(browser,root,1280) as (guest,go):
        code=join(host,'ReplayingHost',touch=True)
        join(guest,'WaitingGuest',friend=code)
        expect(host.locator('#round-start-roster-note')).to_contain_text('Подключены: 2 из 2')
        host.locator('#round-start').tap()
        expect(host.locator('#round-results li')).to_have_count(2,timeout=12500)
        expect(guest.locator('#result-replay')).to_have_text('Следующий раунд запускает хозяин комнаты.')
        expect(guest.locator('#round-start')).to_be_hidden()
        expect(host.locator('#result-replay')).to_have_text('Новый раунд пройдёт в этой же комнате.')
        assert ho==['room','start-round'] and go==['room']
        host.locator('#round-start').tap()
        host.wait_for_function("() => qaControls.frame?.phase==='countdown'||qaControls.frame?.phase==='active'")
        expect(host.locator('#room-code')).to_have_text(code)
        expect(guest.locator('#room-code')).to_have_text(code)
        expect(host.locator('#result-replay')).to_be_hidden()
        assert ho==['room','start-round','start-round'] and go==['room']
print(json.dumps(dict(width=320,quickSearchExplicit=True,hostRestartsSameRoom=True,guestNoButton=True)))
