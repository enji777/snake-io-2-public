"""Loopback Chromium report acceptance; emulated mobile, not measured display Hz."""
import json
import os
import re
import time
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from run import actor, app, frame

DETAIL = re.compile(r'^95% интервалов ≤ \d+(?:[.,]\d+)? мс$')
PAUSES = re.compile(r'^Паузы на переднем плане \(>500 мс\): (\d+) · самая длинная (\d+) мс\.$', re.M)
ROOM_PATH = re.compile(r'^(/room/)[A-HJ-NP-Z2-9]{6}(?=/)')
GAME_REQUESTS = {
    ('GET', '/api/account/me'), ('GET', '/room/[room]/stream'),
    ('POST', '/room'), ('POST', '/room/[room]/heartbeat'),
    ('POST', '/room/[room]/input'), ('POST', '/room/[room]/leave'),
    ('POST', '/room/[room]/start-round'), ('POST', '/room/[room]/resume'),
    ('GET', '/rooms'), ('GET', '/health'),
}
STORE = """() => ({
 local:Object.values(Object.fromEntries(Object.keys(localStorage).map(k=>[k, localStorage.getItem(k)]))),
 session:Object.values(Object.fromEntries(Object.keys(sessionStorage).map(k=>[k, sessionStorage.getItem(k)])))
})"""
BLOCK = """() => new Promise(resolve => requestAnimationFrame(() => setTimeout(() => {
 if (document.hidden) throw new Error('test page was not visible');
 const start = performance.now();
 while (performance.now() - start < 650) {}
 resolve(performance.now() - start);
}, 0)))"""
HIDDEN_BRANCH = """async () => {
 if (document.hidden) throw new Error('test page was already hidden');
 Object.defineProperty(document, 'hidden', {configurable:true, value:true});
 document.dispatchEvent(new Event('visibilitychange'));
 try {
   await new Promise(resolve=>setTimeout(resolve,680));
 } finally {
   delete document.hidden;
   document.dispatchEvent(new Event('visibilitychange'));
 }
}"""


def avoid_walls(page, check, duration=5.8):
    state = frame(page)
    own, field = state['self'], state['world']
    direction = 0 if own['x'] < field['width'] / 2 else 2
    if own['y'] < 100 and direction == 2:
        direction = 1
    turns = [
        ('ArrowRight', lambda x, y, w, h: x > w-225),
        ('ArrowDown', lambda x, y, w, h: y > h-185),
        ('ArrowLeft', lambda x, y, w, h: x < 225),
        ('ArrowUp', lambda x, y, w, h: y < 185),
    ]
    page.locator('#board').focus()
    page.keyboard.press(turns[direction][0])
    deadline = time.monotonic() + duration
    while time.monotonic() < deadline:
        if check():
            return
        state = frame(page)
        own, field = state['self'], state['world']
        assert state['phase'] == 'active' and own['alive'], 'training stopped before sampling'
        if turns[direction][1](own['x'], own['y'], field['width'], field['height']):
            direction = (direction + 1) % len(turns)
            page.keyboard.press(turns[direction][0])
        page.wait_for_timeout(85)
    assert check(), 'training sample not ready'


def leave(page):
    page.evaluate("""() => {
      const room=JSON.parse(sessionStorage.getItem('snake.resume.v1')).room;
      window.qaControlsExpectedClosedStreams??=new Set();
      window.qaControlsExpectedClosedStreams.add('/room/'+room+'/stream');
    }""")
    page.locator('#leave').tap()
    expect(page.locator('#lobby')).to_be_visible()


def run(browser, origin):
    with actor(browser, origin, 390, touch=True) as (page, _):
        options = page.locator('details.game-options>summary')
        report = page.locator('#frame-report')
        detail = page.locator('#frame-detail')
        checkbox = page.locator('#pref-frame-detail')
        nick = 'QaFrameStallPrivacy'
        paths = []
        sent_payloads = []
        private_strings = {nick, origin}

        def request_observer(request):
            path = urlsplit(request.url).path
            paths.append((request.method, ROOM_PATH.sub(r'\1[room]', path)))
            if request.post_data:
                sent_payloads.append(request.post_data)
            authorization = request.headers.get('authorization', '')
            if authorization.startswith('Bearer '):
                private_strings.add(authorization[7:])

        page.context.grant_permissions(['clipboard-read', 'clipboard-write'], origin=origin)
        options.tap()
        expect(checkbox).not_to_be_checked()
        expect(report).to_be_hidden()
        checkbox.tap()
        expect(checkbox).to_be_checked()
        options.tap()

        page.on('request', request_observer)
        page.locator('[name=nick]').fill(nick)
        page.locator('#solo').tap()
        expect(page.locator('#status')).to_have_text('В сети')
        page.locator('#round-start').tap()
        page.wait_for_function('() => qaControls.frame?.phase==="active"&&qaControls.frame?.self?.alive===true')
        avoid_walls(page, lambda: bool(DETAIL.fullmatch(detail.text_content())))
        locator = page.evaluate('JSON.parse(sessionStorage.getItem("snake.resume.v1"))')
        private_strings.update([locator['room'], locator['id']])

        assert page.evaluate(BLOCK) >= 650
        # The next render accounts for the deliberate foreground pause. A
        # visibility transition below is synthetic, not a screen-lock test.
        expect(detail).to_have_text(re.compile(r'^Пауза кадров: [6-8][0-9]{2} мс$'),timeout=2000)
        assert not page.evaluate('document.hidden')
        page.evaluate(HIDDEN_BRANCH)
        playing = page.evaluate(STORE)
        leave(page)
        if not page.locator('details.game-options').evaluate('el=>el.open'):
            options.tap()
        expect(report).to_be_visible()
        assert report.evaluate('e=>e.readOnly') is True
        value = report.input_value()
        pause = PAUSES.search(value)
        assert pause and int(pause[1]) == 1 and 600 <= int(pause[2]) < 850, value
        assert 'Это не частота экрана и не пинг.' in value
        slower=re.search(r'^Интервалы: медиана \d+ мс · p99 \d+ мс · максимум \d+ мс · >50 мс: (\d+) из (\d+)\.$',value,re.M)
        assert slower and 0<=int(slower[1])<=int(slower[2]) and int(slower[2])>0,value
        assert not re.search(r'https?://|@|\b[\da-f]{20,}\b', value, re.I)
        assert all(secret not in value for secret in private_strings if secret)
        assert set(paths) <= GAME_REQUESTS, set(paths) - GAME_REQUESTS
        assert all('Паузы на переднем плане' not in payload and value not in payload
                   for payload in sent_payloads)
        after = page.evaluate(STORE)
        assert all('Паузы на переднем плане' not in item and value not in item
                   for state in (playing, after) for items in state.values() for item in items)
        copy = page.locator('#frame-report-copy')
        copy.tap()
        expect(page.locator('#frame-report-feedback')).to_have_text('Замер скопирован.')
        assert page.evaluate('navigator.clipboard.readText()') == value
        assert page.evaluate(STORE) == after
        assert set(paths) <= GAME_REQUESTS

        page.locator('#solo').tap()
        page.wait_for_function("() => sessionStorage.getItem('snake.resume.v1') !== null")
        expect(page.locator('#status')).to_have_text('В сети')
        leave(page)
        if not page.locator('details.game-options').evaluate('el=>el.open'):
            options.tap()
        expect(report).to_be_visible()
        assert report.input_value() == value, 'an empty training must not replace the measured report'
        return {'viewport': 390, 'foregroundStalls': int(pause[1]),
                'longestStallMs': int(pause[2]), 'syntheticHiddenBranchExcluded': True,
                'clipboardMatches': True, 'reportPrivateAndSessionScoped': True}


if __name__ == '__main__':
    with app() as origin, sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ['CHROMIUM'],
                                    args=['--no-proxy-server', '--disable-dev-shm-usage'])
        try:
            print(json.dumps({'chromium': browser.version, **run(browser, origin)}, ensure_ascii=False))
        finally:
            browser.close()
