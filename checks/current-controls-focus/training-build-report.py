"""Loopback Chromium proof that a pasted training report names executed module bytes."""
import json
import os
import re

from playwright.sync_api import expect, sync_playwright
from run import BASE as ROOT, accepted, actor, app, center, frame

REPORT_PREFIX = 'Формат отчёта: training-v2 · Клиент: '
ID_PATTERN = '[0-9a-f]{16}'
IDENTITY = re.compile(
    rf'^{REPORT_PREFIX}({ID_PATTERN}) · Модуль замера: ({ID_PATTERN})$'
)
# Select only a dedicated assignment with a name deliberately tied to build identity.
STAMP = re.compile(
    rf'(\bconst\s+TRAINING_REPORT_(?:UI|MOTION)_BUILD\s*=\s*[\x27\x22])'
    rf'({ID_PATTERN})(?=[\x27\x22])',
)
FAKE_DOM = 'a0b1c2d3e4f50617'
FAKE_SERVER = '0f1e2d3c4b5a6978'
FAKE_LATE = '1029384756abcdef'
ALT_MODULE = 'f001f002f003f004'


def stamp(source):
    matches = list(STAMP.finditer(source))
    assert len(matches) == 1, 'packaged module must contain one stamped artifact assignment'
    return matches[0]


def spoof_dom(page, value):
    page.evaluate("""value => {
      Object.assign(document.documentElement.dataset,{
        buildCode:value,uiGeneration:value,clientBuild:value,motionBuild:value
      });
      const node=document.createElement('meta');
      node.name='snake-ui-build';node.content=value;document.head.append(node);
      const old=document.querySelector('#lobby-build-code code');
      if(old)old.textContent=value;
      window.SNAKE_UI_BUILD=value;
    }""", value)


def scenario(browser, origin, expected_client, expected_motion, motion_override=None):
    with actor(browser, origin, 390, touch=True) as (page, _):
        if motion_override is not None:
            def alternate_motion(route):
                upstream = route.fetch()
                assert upstream.status == 200
                actual = upstream.text()
                identifier = stamp(actual)
                assert identifier[2] == expected_motion
                changed = actual[:identifier.start(2)] + motion_override + actual[identifier.end(2):]
                route.fulfill(response=upstream, body=changed)
            page.route(origin+'/motion.js', alternate_motion)
            page.reload(wait_until='domcontentloaded')

        board = page.locator('#board')
        options = page.locator('.game-options summary')
        report = page.locator('#frame-report')
        page.context.grant_permissions(['clipboard-read', 'clipboard-write'], origin=origin)
        options.tap()
        pref = page.locator('#pref-frame-detail')
        expect(pref).not_to_be_checked()
        pref.tap()
        options.tap()
        spoof_dom(page, FAKE_DOM)

        observed_admission = []

        def fake_server_version(route):
            upstream = route.fetch()
            assert upstream.status == 201
            data = upstream.json()
            data.update(buildCode=FAKE_SERVER, uiGeneration=FAKE_SERVER,
                        clientBuild=FAKE_SERVER, motionBuild=FAKE_SERVER,
                        reportSchema=FAKE_SERVER)
            observed_admission.append(True)
            route.fulfill(response=upstream, json=data)
        page.route(origin+'/room', fake_server_version)

        page.locator('#solo').tap()
        expect(page.locator('#status')).to_have_text('В сети')
        assert observed_admission == [True]
        page.locator('#round-start').tap()
        page.wait_for_function(
            "() => qaControls.frame?.phase==='active'&&qaControls.frame.self?.alive"
        )
        state = frame(page)
        x = .75 if state['self']['x'] < state['world']['width'] / 2 else .25
        cdp = page.context.new_cdp_session(page)
        accepted(page, lambda: cdp.send('Input.dispatchTouchEvent', {
            'type':'touchStart','touchPoints':[{**center(board, x, .22), 'id':52}]
        }), False)
        cdp.send('Input.dispatchTouchEvent', {'type':'touchEnd','touchPoints':[]})
        # Late DOM substitutions cannot change a sample made by loaded modules.
        spoof_dom(page, FAKE_LATE)
        page.evaluate("""() => {
          const room=JSON.parse(sessionStorage.getItem('snake.resume.v1')).room;
          (window.qaControlsExpectedClosedStreams ??= new Set()).add('/room/'+room+'/stream');
        }""")
        page.locator('#leave').tap()
        expect(page.locator('#lobby')).to_be_visible()
        if not page.locator('details.game-options').evaluate('el => el.open'):
            options.tap()
        expect(report).to_be_visible()
        value = report.input_value()
        lines = value.splitlines()
        assert len(lines) >= 2
        found = IDENTITY.fullmatch(lines[1])
        assert found, value
        assert found.groups() == (expected_client, motion_override or expected_motion), value
        assert all(fake not in value for fake in (FAKE_DOM, FAKE_SERVER, FAKE_LATE)), value
        page.locator('#frame-report-copy').tap()
        expect(page.locator('#frame-report-feedback')).to_have_text('Замер скопирован.')
        assert page.evaluate('navigator.clipboard.readText()') == value
        assert lines[1] not in json.dumps(page.evaluate("""() => ({
            local:{...localStorage},session:{...sessionStorage}
        })"""), ensure_ascii=False)
        return {'compiledClient': found[1], 'executedMotion': found[2],
                'ignoredSpoofedVersions': True, 'clipboardMatches': True}


if __name__ == '__main__':
    client, motion = (
        stamp((ROOT/'online/public'/name).read_text(encoding='utf-8'))[2]
        for name in ('client.js', 'motion.js')
    )
    assert ALT_MODULE not in {client, motion, FAKE_DOM, FAKE_SERVER, FAKE_LATE}
    with app() as origin, sync_playwright() as pw, pw.chromium.launch(
        executable_path=os.environ['CHROMIUM'],
        args=['--no-proxy-server', '--disable-dev-shm-usage'],
    ) as browser:
        print(json.dumps({'chromium': browser.version, 'viewport': 390,
              'packaged': scenario(browser, origin, client, motion),
              'alternateMotion': scenario(browser, origin, client, motion, ALT_MODULE)},
              ensure_ascii=False), flush=True)
