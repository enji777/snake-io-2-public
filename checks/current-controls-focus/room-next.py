"""Named room, optional readiness and next-round reservation on owned loopback."""
import json
import os
import time
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from run import actor, app, result_list

HOST = 'Маяк'
PEER = 'Волна'
QUEUED = 'ReservePilot'
ROOM_NAME = 'Комната у маяка'
PASSWORD = 'Rnd4X7'


def act(target, touch=False):
    target.tap() if touch else target.click()


def wait_network(page):
    expect(page.locator('#lobby')).to_be_hidden()
    expect(page.locator('#status')).to_have_text('В сети')


def room_row(page, room):
    return page.locator(f'[data-room-code="{room}"]')


def register(page, username, touch=False):
    act(page.locator('#shell-account-button'), touch)
    profile = page.frame_locator('#shell-profile-frame')
    profile.locator('#auth [name=username]').fill(username)
    profile.locator('#auth [name=password]').fill('synthetic-next-player-405')
    with page.expect_response(lambda r:r.url.endswith('/api/account/register')) as registered:
        act(profile.locator('#auth [value=register]'), touch)
    assert registered.value.status == 201
    expect(profile.locator('#balance')).to_have_text('Игровые монеты: 100')
    act(page.locator('[data-shell-close="shell-profile"]'), touch)
    expect(page.locator('#shell-profile')).to_be_hidden()


def wallet(page, origin, balance, history):
    until = time.monotonic() + 4
    while True:
        response = page.request.get(origin + '/api/account/me')
        assert response.status == 200
        data = response.json()
        recent = data['recentMatches']
        if data['balance'] == balance and len(recent) == history:
            assert all(row['coins'] == 10 for row in recent)
            return
        assert time.monotonic() < until, (data['balance'], len(recent), balance, history)
        time.sleep(.15)


def start(host):
    button = host.locator('#round-start')
    expect(button).to_be_enabled()
    with host.expect_response(lambda r:r.url.endswith('/start-round') and r.request.method=='POST') as started:
        button.click()
    assert started.value.status == 200
    host.wait_for_function("() => qaControls.frame?.phase==='active'")


def check(browser, origin, width, touch):
    with actor(browser, origin, 1280) as (host, host_events), \
         actor(browser, origin, 1280) as (peer, peer_events), \
         actor(browser, origin, width, touch) as (queued, queued_events):
        register(queued, QUEUED, touch)
        register(peer, 'FirstRunner')
        queued_inputs = []
        queued.on('request', lambda r: queued_inputs.append(r.method)
                  if r.method == 'POST' and urlsplit(r.url).path.endswith('/input') else None)
        host.locator('[name=nick]').fill(HOST)
        host.locator('#room-name').fill(ROOM_NAME)
        host.locator('#room-access').select_option('password')
        host.locator('#room-password').fill(PASSWORD)
        host.locator('#submit').click()
        wait_network(host)
        room = host.locator('#room-code').inner_text()

        peer.locator('[name=nick]').fill(PEER)
        peer.locator('#room-directory summary').click()
        expect(room_row(peer,room)).to_contain_text(ROOM_NAME)
        expect(room_row(peer,room)).to_contain_text('1/8')
        room_row(peer,room).click()
        expect(peer.locator('#room-password')).to_be_focused()
        peer.locator('#room-password').fill(PASSWORD)
        peer.locator('#submit').click()
        wait_network(peer)

        roster = host.locator('#waiting-roster-list li')
        expect(roster).to_have_count(2)
        peer_row = roster.filter(has_text=PEER)
        toggle = peer.locator('#room-ready-toggle')
        expect(toggle).to_have_attribute('aria-pressed', 'false')
        toggle.click()
        expect(toggle).to_have_attribute('aria-pressed', 'true')
        expect(peer_row.locator('.waiting-roster-ready')).to_have_text('Готов')
        toggle.click()
        expect(toggle).to_have_attribute('aria-pressed', 'false')
        expect(peer_row.locator('.waiting-roster-ready')).to_have_text('Не готов')
        expect(host.locator('#round-start')).to_be_enabled()

        act(queued.locator('#room-directory summary'), touch)
        item = room_row(queued,room)
        expect(item).to_contain_text(ROOM_NAME)
        assert queued.evaluate('innerWidth===document.documentElement.scrollWidth')
        assert item.bounding_box()['height'] >= 44
        start(host) # The peer is unready; readiness never grants a veto.
        act(queued.locator('#refresh-room-directory'), touch)
        expect(item).to_contain_text('На следующий раунд')
        act(item, touch)
        password = queued.locator('#room-password')
        expect(password).to_be_focused()
        expect(queued.locator('#lobby')).to_be_visible()
        expect(queued.locator('#room-password-target')).to_contain_text(ROOM_NAME+' · '+room)
        booking=queued.locator('#submit')
        expect(booking).to_have_text('Записаться на следующий раунд',timeout=1500)
        expect(queued.locator('#friend-code-note')).to_have_text('Введи пароль комнаты, чтобы занять место в следующем раунде.')
        assert queued_events == []
        password.fill(PASSWORD)
        with queued.expect_response(lambda r:r.url==origin+'/room' and r.request.method=='POST') as admitted:
            act(booking, touch)
        assert admitted.value.status==201 and admitted.value.request.post_data_json['nextRound'] is True
        wait_network(queued)
        expect(queued.locator('#room-code')).to_have_text(room)
        expect(queued.locator('#queued-next-round')).to_be_visible()
        expect(queued.locator('#boost')).to_be_disabled()
        assert queued.evaluate('qaControls.frame?.self?.alive') is not True
        queued.locator('#board').focus()
        queued.keyboard.press('Space')
        assert queued_inputs == []
        assert PASSWORD not in queued.url

        finals = host.locator('#round-results li')
        expect(finals).to_have_count(2, timeout=12000)
        expect(peer.locator('#round-results li')).to_have_count(2)
        first = result_list(host)
        assert first == result_list(peer)
        assert not any(QUEUED in line for line in first)
        expect(queued.locator('#queued-next-round')).to_be_visible()
        expect(queued.locator('#round-results')).to_be_hidden()
        wallet(peer, origin, 110, 1)
        wallet(queued, origin, 100, 0)
        expect(queued.locator('#room-code')).to_have_text(room)

        start(host)
        expect(queued.locator('#queued-next-round')).to_be_hidden()
        queued.wait_for_function("() => qaControls.frame?.phase==='active' && qaControls.frame?.self?.alive===true")
        expect(queued.locator('#boost')).to_be_enabled()
        expect(finals).to_have_count(3,timeout=12000)
        for page in [peer, queued]:
            expect(page.locator('#round-results li')).to_have_count(3)
            assert result_list(page) == result_list(host)
        assert any(QUEUED in line for line in result_list(host))
        wallet(peer, origin, 120, 2)
        wallet(queued, origin, 110, 1)
        assert queued_events == ['room']
        assert host_events == ['room','start-round','start-round']
        assert peer_events == ['room']
        return dict(engine=browser.version,width=width,touch=touch,nameInDirectory=True,
                    readyToggledBothWays=True,hostCanStartWithUnreadyGuest=True,
                    queuedDuringActive=True,noInputDuringReservation=True,
                    firstRoster=2,nextRoster=3,previousReward=0,nextReward=10,
                    sameRoomAndFinal=True)


if __name__ == '__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,width in [('chromium',320),('webkit',1280)]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):
                continue
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app('room-next-fixture.mjs') as origin:
                rows.append(check(browser,origin,width,kind=='chromium'))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
