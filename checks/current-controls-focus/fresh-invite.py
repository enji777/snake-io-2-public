"""Fresh mobile visitor, gated live password room, explicit next-round admission."""
import json,os
from contextlib import contextmanager
from urllib.parse import parse_qs,urlsplit
from playwright.sync_api import expect,sync_playwright
from run import OBSERVE,app

ACCESS='room-list-fixture-code'
PASSWORD='mock-room-only'
@contextmanager
def client(browser,origin,width):
    context=browser.new_context(viewport=dict(width=width,height=844),has_touch=width==320,is_mobile=width==320,locale='ru-RU',service_workers='block')
    context.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
    page=context.new_page()
    page.add_init_script(OBSERVE)
    joins=[]
    page.on('request',lambda r:joins.append(r.post_data_json) if r.url==origin+'/room' and r.method=='POST' else None)
    try:yield page,joins
    finally:
        try:page.evaluate('window.qaControlsClosing=true')
        except Exception:pass
        context.close()

def unlock(page,url,room=None):
    page.goto(url,wait_until='domcontentloaded')
    if room:expect(page.locator('input[name=room]')).to_have_value(room)
    page.locator('#code').fill(ACCESS)
    with page.expect_navigation(wait_until='domcontentloaded'):
        page.locator('button[type=submit]').click()
    expect(page.locator('#lobby')).to_be_visible()

with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app('fresh-invite-fixture.mjs') as origin:
    with client(browser,origin,1280) as (host,_),client(browser,origin,320) as (visitor,joins):
        unlock(host,origin+'/')
        host.locator('#room-nickname').fill('InviteOwner')
        host.locator('#room-access').select_option('password')
        host.locator('#room-password').fill(PASSWORD)
        host.locator('#submit').click()
        expect(host.locator('#status')).to_have_text('В сети')
        expect(host.locator('#room-access-status')).to_have_text('Видна в списке · нужен пароль комнаты')
        room=host.locator('#room-code').inner_text()
        host.context.grant_permissions(['clipboard-read','clipboard-write'],origin=origin)
        host.locator('#share').click()
        expect(host.locator('#invite-status')).to_have_text('Ссылка скопирована. Передай пароль комнаты отдельно.')
        url=host.evaluate('navigator.clipboard.readText()')
        assert parse_qs(urlsplit(url).query)=={'room':[room]}
        assert PASSWORD not in url and ACCESS not in url
        expect(host.locator('#round-start')).to_be_enabled()
        host.locator('#round-start').click()
        host.wait_for_function("() => qaControls.frame?.phase==='active'")
        expect(host.locator('#room-access-status')).to_be_hidden()
        unlock(visitor,url,room)
        expect(visitor.locator('#friend-code')).to_have_value(room)
        assert not joins
        summary=visitor.locator('#room-directory summary')
        summary.tap()
        card=visitor.locator(f'[data-room-code="{room}"]')
        expect(card).to_be_visible()
        visitor.locator('#room-filter-summary').tap()
        visitor.locator('#room-filter-query').fill('другая комната')
        expect(card).to_be_hidden()
        summary.tap()
        visitor.locator('#submit').tap()
        expect(visitor.locator('#lobby-find-active-room')).to_be_visible()
        assert len(joins)==1 and 'nextRound' not in joins[0]
        path=origin+'/rooms'
        mode='bad-other'
        def partial(route):
            source=route.fetch(max_redirects=0)
            rows=source.json()['rooms']
            selected=next(row for row in rows if row['code']==room)
            extra={'code':'ABCDEF' if room!='ABCDEF' else 'BCDEFG'} if mode=='bad-other' else {
                **selected,'players':selected['players']+1}
            route.fulfill(response=source,json={'rooms':[selected,extra]})
        visitor.route(path,partial)
        visitor.locator('#lobby-find-active-room').tap()
        expect(visitor.locator('#room-directory-status')).to_contain_text('Часть комнат не удалось загрузить')
        expect(card).to_be_visible()
        expect(card).to_be_focused()
        expect(card).to_have_attribute('data-invited-room','')
        expect(visitor.locator('#room-directory-link-target')).to_contain_text(room)
        expect(visitor.locator('#room-filter-query')).to_have_value('другая комната')
        expect(card).to_contain_text('Идёт раунд')
        expect(card).to_contain_text('На следующий раунд')
        expect(visitor.locator('#room-directory-availability')).to_be_hidden()
        assert len(joins)==1
        notice=visitor.locator('#room-directory-link-target')
        refresh=visitor.locator('#refresh-room-directory')
        mode='conflict'
        refresh.tap()
        expect(card).to_contain_text('Доступность не подтверждена')
        expect(notice).to_be_hidden()
        assert card.get_attribute('data-invited-room') is None
        card.press('Enter')
        assert len(joins)==1
        visitor.unroute(path,partial)
        refresh.tap()
        expect(notice).to_be_visible()
        expect(card).to_have_attribute('data-invited-room','')
        expect(visitor.locator('#room-directory-availability')).to_have_text('Войти сейчас: 0 · На следующий раунд: 1')
        card.tap()
        expect(visitor.locator('#room-password')).to_be_focused()
        assert len(joins)==1
        visitor.locator('#room-password').fill(PASSWORD)
        visitor.locator('#submit').tap()
        expect(visitor.locator('#queued-next-round')).to_be_visible()
        assert [x.get('nextRound') for x in joins]==[None,True]
        expect(host.locator('#round-results li')).to_have_count(1,timeout=16000)
        expect(visitor.locator('#round-results')).to_be_hidden()
        expect(visitor.locator('#queued-next-round')).to_be_visible()
    with client(browser,origin,1280) as (host,_),client(browser,origin,320) as (visitor,joins):
        unlock(host,origin+'/')
        host.locator('#room-access').select_option('code')
        host.locator('#submit').click()
        expect(host.locator('#status')).to_have_text('В сети')
        room=host.locator('#room-code').inner_text()
        host.locator('#round-start').click()
        host.wait_for_function("() => qaControls.frame?.phase==='active'")
        unlock(visitor,origin+'/?room='+room,room)
        visitor.locator('#submit').tap()
        visitor.locator('#lobby-find-active-room').tap()
        expect(visitor.locator('#room-directory-link-target')).to_contain_text('Этой комнаты нет')
        expect(visitor.locator(f'[data-room-code="{room}"]')).to_have_count(0)
        expect(visitor.locator('#friend-code')).to_have_value(room)
        assert len(joins)==1 and 'nextRound' not in joins[0]
    with client(browser,origin,1280) as (host,_),client(browser,origin,320) as (visitor,joins):
        unlock(host,origin+'/')
        host.locator('#room-access').select_option('open')
        host.locator('#submit').click()
        expect(host.locator('#status')).to_have_text('В сети')
        room=host.locator('#room-code').inner_text()
        host.locator('#round-start').click()
        host.wait_for_function("() => qaControls.frame?.phase==='active'")
        unlock(visitor,origin+'/?room='+room,room)
        visitor.locator('#submit').tap()
        visitor.locator('#lobby-find-active-room').tap()
        card=visitor.locator(f'[data-room-code="{room}"]')
        expect(card).to_have_attribute('data-invited-room','')
        expect(card).to_be_focused()
        notice=visitor.locator('#room-directory-link-target')
        expect(notice).to_contain_text('найдена')
        expect(host.locator('#round-results li')).to_have_count(1,timeout=16000)
        host.evaluate("code=>{window.qaControlsExpectedClosedStreams=new Set(['/room/'+code+'/stream']);}",room)
        host.locator('#leave').click()
        expect(host.locator('#lobby')).to_be_visible()
        visitor.locator('#refresh-room-directory').tap()
        expect(card).to_have_count(0)
        expect(notice).to_have_text('Комнаты по приглашению больше нет в списке.')
        expect(visitor.locator('#friend-code')).to_have_value(room)
        assert len(joins)==1 and 'nextRound' not in joins[0]
print(json.dumps(dict(width=320, gateKeptRoomCode=True, clipboardCodeOnly=True, filteredExactCardFocused=True,
                      partialInviteResolvedAndConflictBlocked=True, explicitListedReservation=True, excludedFromPreviousFinal=True, hiddenRoomNotExposed=True, closedRoomHintUpdated=True)))
