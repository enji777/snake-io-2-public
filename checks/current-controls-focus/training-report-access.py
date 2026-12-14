"""Loopback Chromium proof of finding and discarding a training report."""
import json
import os
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from run import accepted, actor, app, center, facts, frame

STORE = "() => ({local:{...localStorage},session:{...sessionStorage}})"
CLIPBOARD_SENTINEL = 'QA clipboard text: do not replace automatically'


def scenario(browser, origin, width, touch):
    with actor(browser, origin, width, touch=touch) as (page, _):
        options, summary, pref, report, shortcut, copy, discard, feedback = (
            page.locator(selector) for selector in (
                'details.game-options', 'details.game-options > summary', '#pref-frame-detail',
                '#frame-report', '#open-training-report', '#frame-report-copy',
                '#frame-report-discard', '#frame-report-feedback',
            )
        )
        expect(shortcut).to_have_count(1)
        expect(shortcut).to_be_hidden()
        page.context.grant_permissions(['clipboard-read', 'clipboard-write'], origin=origin)
        clipboard = lambda: page.evaluate('navigator.clipboard.readText()')

        def activate(locator):
            if touch:
                locator.tap()
            else:
                locator.focus()
                page.keyboard.press('Enter')

        activate(summary)
        expect(pref).not_to_be_checked()
        expect(report).to_be_hidden()
        if touch:
            pref.tap()
        else:
            pref.focus()
            page.keyboard.press('Space')
        expect(pref).to_be_checked()
        activate(summary)
        expect(options).not_to_have_attribute('open', '')
        expect(shortcut).to_be_hidden()

        activate(page.locator('#solo'))
        expect(page.locator('#status')).to_have_text('В сети')
        activate(page.locator('#round-start'))
        page.wait_for_function(
            "() => qaControls.frame?.phase==='active'&&qaControls.frame.self?.alive",
            timeout=4000,
        )
        expect(shortcut).to_be_hidden()
        board = page.locator('#board')
        state = frame(page)
        x = .75 if state['self']['x'] < state['world']['width'] / 2 else .25
        if touch:
            cdp = page.context.new_cdp_session(page)
            mark = len(facts(page))
            command = accepted(page, lambda: cdp.send('Input.dispatchTouchEvent', {
                'type':'touchStart','touchPoints':[{**center(board, x, .22), 'id':48}],
            }), False)
            cdp.send('Input.dispatchTouchEvent', {'type':'touchEnd','touchPoints':[]})
            assert any(row['kind']=='pointerdown' and row['target']=='board' and row['trusted']
                       for row in facts(page)[mark:])
        else:
            board.focus()
            down = accepted(page, lambda: page.keyboard.down('Space'), True)
            command = accepted(page, lambda: page.keyboard.up('Space'), False,
                               lambda candidate: candidate['seq'] > down['seq'])
        assert frame(page)['self']['ack'] >= command['seq']

        page.evaluate("""() => {
          const room=JSON.parse(sessionStorage.getItem('snake.resume.v1')).room;
          (window.qaControlsExpectedClosedStreams ??= new Set()).add('/room/'+room+'/stream');
        }""")
        activate(page.locator('#leave'))
        expect(page.locator('#lobby')).to_be_visible(timeout=5000)
        expect(shortcut).to_be_visible()
        expect(report).to_be_hidden()
        assert 'Отклик игры:' in report.input_value()
        original_report = report.input_value()
        page.locator('#room-mode').select_option('timed')
        with page.expect_response(lambda response: response.url == origin + '/room'
                                  and response.request.method == 'POST') as admitted:
            activate(page.locator('#submit'))
        assert admitted.value.status == 201, admitted.value.status
        expect(page.locator('#game')).to_be_visible()
        expect(page.locator('#status')).to_have_text('В сети')
        page.evaluate("""() => {
          const room=JSON.parse(sessionStorage.getItem('snake.resume.v1')).room;
          (window.qaControlsExpectedClosedStreams ??= new Set()).add('/room/'+room+'/stream');
        }""")
        activate(page.locator('#leave'))
        expect(page.locator('#lobby')).to_be_visible(timeout=5000)
        expect(shortcut).to_be_visible()
        assert report.input_value() == original_report

        activate(page.locator('#solo'))
        expect(page.locator('#game')).to_be_visible()
        expect(page.locator('#status')).to_have_text('В сети')
        page.evaluate("""() => {
          const room=JSON.parse(sessionStorage.getItem('snake.resume.v1')).room;
          (window.qaControlsExpectedClosedStreams ??= new Set()).add('/room/'+room+'/stream');
        }""")
        # Leave before starting a new measured round: it has no new evidence.
        activate(page.locator('#leave'))
        expect(page.locator('#lobby')).to_be_visible(timeout=5000)
        expect(shortcut).to_be_visible()
        assert report.input_value() == original_report

        page.evaluate('(text) => navigator.clipboard.writeText(text)', CLIPBOARD_SENTINEL)
        stored = page.evaluate(STORE)
        observed = []
        page.on('request', lambda request: observed.append(
            (request.method, urlsplit(request.url).path)
        ))

        activate(shortcut)
        expect(options).to_have_attribute('open', '')
        expect(shortcut).to_be_hidden()
        expect(report).to_be_visible()
        expect(copy).to_be_focused()
        expect(feedback).to_be_empty()
        assert clipboard() == CLIPBOARD_SENTINEL
        assert page.evaluate(STORE) == stored

        activate(summary)
        expect(report).to_be_hidden()
        expect(shortcut).to_be_visible()
        activate(summary)
        expect(report).to_be_visible()
        expect(shortcut).to_be_hidden()

        # Close settings while a genuine click is waiting for the browser.
        # The requested write cannot be undone, but its feedback must not
        # reappear on return. No other write should be requested automatically.
        page.evaluate("""() => {
          const clipboard = navigator.clipboard;
          window.qaCopyCalls = 0;
          Object.defineProperty(clipboard, 'writeText', {configurable:true, value: () => {
            window.qaCopyCalls++;
            return new Promise(resolve => {window.qaResolveCopy = resolve;});
          }});
        }""")
        activate(copy)
        page.wait_for_function('window.qaCopyCalls === 1')
        activate(summary)
        expect(shortcut).to_be_visible()
        page.evaluate("""async () => {
          window.qaResolveCopy();
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          delete navigator.clipboard.writeText;
        }""")
        assert feedback.inner_text() == ''
        assert page.evaluate('window.qaCopyCalls') == 1
        activate(summary)
        expect(report).to_be_visible()
        expect(feedback).to_be_empty()

        # Copy is deliberate; opening and discarding cannot perform that action.
        value = report.input_value()
        activate(copy)
        expect(feedback).to_have_text('Замер скопирован.')
        assert clipboard() == value

        activate(discard)
        expect(summary).to_be_focused()
        expect(report).to_be_hidden()
        expect(shortcut).to_be_hidden()
        expect(feedback).to_be_empty()
        expect(pref).to_be_checked()
        assert report.input_value() == ''
        assert clipboard() == value
        assert page.evaluate(STORE) == stored

        activate(summary)
        expect(shortcut).to_be_hidden()
        activate(summary)
        expect(report).to_be_hidden()
        expect(shortcut).to_be_hidden()
        assert observed == [], observed
        return {'viewport': width, 'touchSseAck': touch, 'keyboardEnter': not touch,
                'shortcutFocusesCopy': True, 'manualCopyOnly': True, 'survivesOrdinaryRoom': True, 'survivesEmptyTraining': True,
                'discardClearsReportAndReturnsFocus': True, 'localRequests': len(observed)}


if __name__ == '__main__':
    with app() as origin, sync_playwright() as pw, pw.chromium.launch(
        executable_path=os.environ['CHROMIUM'],
        args=['--no-proxy-server', '--disable-dev-shm-usage'],
    ) as browser:
        print(json.dumps({'chromium': browser.version,
                          'mobile': scenario(browser, origin, 390, touch=True),
                          'desktop': scenario(browser, origin, 1280, touch=False)},
                         ensure_ascii=False), flush=True)
