"""Loopback Chromium: failed native capture is not a stuck or unhandled gesture."""
import json
import os
from playwright.sync_api import expect, sync_playwright
from run import accepted, actor, app, center, frame


def scenario(browser, origin):
    with actor(browser, origin, 390, touch=True) as (page, _):
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.locator('#solo').tap()
        expect(page.locator('#status')).to_have_text('В сети')
        page.locator('#round-start').tap()
        page.wait_for_function(
            "() => qaControls.frame?.phase==='active'&&qaControls.frame.self?.alive",
            timeout=5000,
        )
        board, boost = page.locator('#board'), page.locator('#boost')
        expect(boost).to_be_enabled()
        cdp = page.context.new_cdp_session(page)
        def touch(kind, points):
            return cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': points})
        page.evaluate("""() => {
          window.captureFailures=[];
          for (const id of ['board','boost']) {
            const node=document.getElementById(id), real=node.setPointerCapture;
            node.setPointerCapture=function(pointer) {
              node.setPointerCapture=real;
              captureFailures.push(id);
              throw new DOMException('QA contact already gone','NotFoundError');
            };
          }
        }""")
        own = frame(page)['self']
        side = .74 if own['x'] < frame(page)['world']['width'] / 2 else .26
        aim = {**center(board, side, .27), 'id': 42}
        boost_point = {**center(boost), 'id': 43}
        touch('touchStart', [aim])
        touch('touchStart', [aim, boost_point])
        expect(boost).to_have_attribute('aria-pressed', 'false')
        assert page.evaluate('captureFailures') == ['board', 'boost']
        assert not errors, errors
        touch('touchEnd', [])
        next_aim = {**center(board, side, .74), 'id': 44}
        accepted(page, lambda: touch('touchStart', [next_aim]), False)
        next_boost = {**center(boost), 'id': 45}
        accepted(page, lambda: touch('touchStart', [next_aim, next_boost]), True)
        expect(boost).to_have_attribute('aria-pressed', 'true')
        accepted(page, lambda: touch('touchCancel', []), False)
        expect(boost).to_have_attribute('aria-pressed', 'false')
        assert not errors, errors
        return {'captureDenied': 2, 'nextSteeringAndBoostAcknowledged': True, 'cancelClearsBoost': True}

if __name__ == '__main__':
    with app() as origin, sync_playwright() as pw, pw.chromium.launch(
        executable_path=os.environ['CHROMIUM'],
    ) as browser:
        print(json.dumps(scenario(browser, origin)),flush=True)
