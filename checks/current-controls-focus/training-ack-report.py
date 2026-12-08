"""Loopback Chromium proof of optional training input-to-ACK summary."""
import json
import os
import re
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from run import accepted, actor, app, center, facts, frame

ACK_LINE = re.compile(
    r'^Отклик игры: (\d+) подтверждени(?:е|я|й) · медиана ([\d.,]+) мс · '
    r'p95 ([\d.,]+) мс · максимум ([\d.,]+) мс\. Это не пинг\.$',
    re.M,
)
ROOM_PATH = re.compile(r'^(/room/)[A-HJ-NP-Z2-9]{6}(?=/)')
GAME_REQUESTS = {
    ('GET', '/api/account/me'), ('GET', '/room/[room]/stream'),
    ('POST', '/room'), ('POST', '/room/[room]/input'),
    ('POST', '/room/[room]/start-round'), ('POST', '/room/[room]/heartbeat'),
    ('POST', '/room/[room]/resume'), ('POST', '/room/[room]/leave'),
    ('GET', '/rooms'), ('GET', '/health'),
}
STORE = """() => ({
 local:Object.fromEntries(Object.keys(localStorage).map(k=>[k, localStorage.getItem(k)])),
 session:Object.fromEntries(Object.keys(sessionStorage).map(k=>[k, sessionStorage.getItem(k)]))
})"""
SAVE_ID = "() => JSON.parse(sessionStorage.getItem('snake.resume.v1'))"


def admit(page):
    page.locator('#solo').tap()
    page.wait_for_function("() => sessionStorage.getItem('snake.resume.v1') !== null")
    expect(page.locator('#status')).to_have_text('В сети', timeout=6500)


def leave(page):
    page.evaluate("""() => {
      const room=JSON.parse(sessionStorage.getItem('snake.resume.v1')).room;
      (window.qaControlsExpectedClosedStreams ??= new Set()).add('/room/'+room+'/stream');
    }""")
    page.locator('#leave').tap()
    expect(page.locator('#lobby')).to_be_visible(timeout=5000)


def run(browser, origin):
    with actor(browser, origin, 390, touch=True) as (page, _):
        options, pref, report = (page.locator(selector) for selector in
                                 ('.game-options summary', '#pref-frame-detail', '#frame-report'))
        board = page.locator('#board')
        who = 'QaInputAckPrivate'
        private = {origin, who}
        requests = []
        sent = []

        def observe(request):
            path = urlsplit(request.url).path
            requests.append((request.method, ROOM_PATH.sub(r'\1[room]', path)))
            if request.post_data:
                sent.append(request.post_data)
            authorization = request.headers.get('authorization', '')
            if authorization.startswith('Bearer '):
                private.add(authorization[7:])

        def show_options():
            if not page.locator('details.game-options').evaluate('el => el.open'):
                options.tap()

        page.context.grant_permissions(['clipboard-read', 'clipboard-write'], origin=origin)
        show_options()
        expect(pref).not_to_be_checked()
        expect(report).to_be_hidden()
        pref.tap()
        expect(pref).to_be_checked()
        options.tap()
        page.on('request', observe)
        page.locator('[name=nick]').fill(who)
        admit(page)
        locator = page.evaluate(SAVE_ID)
        private.update([locator['room'], locator['id']])
        cdp = page.context.new_cdp_session(page)

        def touch(kind, points):
            cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': points})

        page.locator('#round-start').tap()
        page.wait_for_function("() => qaControls.frame?.phase==='active'&&qaControls.frame.self?.alive",
                               timeout=4000)
        state = frame(page)
        x = .75 if state['self']['x'] < state['world']['width'] / 2 else .25
        first = {**center(board, x, .22), 'id': 64}
        moved = {**center(board, x, .78), 'id': 64}
        mark = len(facts(page))
        one = accepted(page, lambda: touch('touchStart', [first]), False)
        two = accepted(page, lambda: touch('touchMove', [moved]), False,
                       lambda command: command['seq'] > one['seq'])
        touch('touchEnd', [])
        assert one['seq'] < two['seq'] <= frame(page)['self']['ack']
        assert any(e['kind']=='pointerdown' and e['target']=='board' and e['trusted']
                   for e in facts(page)[mark:])
        during = page.evaluate(STORE)
        leave(page)
        show_options()
        expect(report).to_be_visible()
        assert report.evaluate('e => e.readOnly') is True
        value = report.input_value()
        measured = ACK_LINE.search(value)
        assert measured, value
        n = int(measured[1])
        median, p95, largest = (float(measured[i].replace(',', '.')) for i in [2,3,4])
        assert n >= 2 and 0 <= median <= p95 <= largest, value
        assert 'Окно: 3 с.' not in value, 'expected ACK report before the first full frame window'
        assert not re.search(r'https?://|@|\b[\da-f]{20,}\b', value, re.I)
        assert all(secret not in value for secret in private if secret)
        assert set(requests) <= GAME_REQUESTS, set(requests) - GAME_REQUESTS
        assert all('Отклик игры:' not in payload and value not in payload for payload in sent)
        after = page.evaluate(STORE)
        assert all('Отклик игры:' not in item and value not in item
                   for state in (during, after) for items in state.values() for item in items.values())
        page.locator('#frame-report-copy').tap()
        expect(page.locator('#frame-report-feedback')).to_have_text('Замер скопирован.')
        assert page.evaluate('navigator.clipboard.readText()') == value
        assert page.evaluate(STORE) == after
        assert set(requests) <= GAME_REQUESTS

        admit(page)
        assert page.evaluate(SAVE_ID)['room'] != locator['room']
        leave(page)
        show_options()
        expect(report).to_be_hidden()
        assert report.input_value() == ''
        return dict(viewport=390, trustedTouchSseAcks=2, sampledAcks=n, earlyCopy=True,
                    clipboardMatches=True, noDisclosureOrPersistence=True, freshTrainingClears=True)


if __name__ == '__main__':
    with app() as origin, sync_playwright() as pw, pw.chromium.launch(
        executable_path=os.environ['CHROMIUM'],
        args=['--no-proxy-server', '--disable-dev-shm-usage'],
    ) as browser:
        print(json.dumps({'chromium': browser.version, **run(browser, origin)}, ensure_ascii=False))
