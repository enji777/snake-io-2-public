"""Loopback Chromium: exiting the arena releases a still-held steering pointer."""
import json
import os

from playwright.sync_api import expect, sync_playwright
from run import accepted, actor, app, center, frame, join


def scenario(browser, origin):
    with actor(browser, origin, 390, touch=True) as (page, events):
        room = join(page, 'TouchExit', mode='sandbox', touch=True)
        page.wait_for_function('() => qaControls.frame?.self?.alive')
        board, lobby = page.locator('#board'), page.locator('#lobby')
        side = .74 if frame(page)['self']['x'] < frame(page)['world']['width'] / 2 else .26
        cdp = page.context.new_cdp_session(page)
        point = {**center(board, side, .27), 'id': 42}
        page.evaluate("""() => {
          const board=document.getElementById('board'), real=board.releasePointerCapture;
          window.exitCapture={id:null,released:[]};
          board.addEventListener('pointerdown', e => {if(e.isTrusted)exitCapture.id=e.pointerId;});
          board.releasePointerCapture=function(id) {
            exitCapture.released.push(id);
            return real.call(this,id);
          };
        }""")
        accepted(page, lambda: cdp.send('Input.dispatchTouchEvent', {
            'type':'touchStart','touchPoints':[point],
        }), False)
        assert board.evaluate('e => e.hasPointerCapture(exitCapture.id)')
        # Trigger the normal activation handler without moving focus first,
        # as an accessibility activation can. Keep the steering finger down.
        page.evaluate("room => (window.qaControlsExpectedClosedStreams ??= new Set()).add('/room/'+room+'/stream')", room)
        page.locator('#leave').evaluate('e => e.click()')
        expect(lobby).to_be_visible(timeout=5000)
        assert page.evaluate('exitCapture.released.length===1 && exitCapture.released[0]===exitCapture.id')
        assert not board.evaluate('e => e.hasPointerCapture(exitCapture.id)')
        cdp.send('Input.dispatchTouchEvent', {'type':'touchEnd','touchPoints':[]})
        join(page, 'TouchAgain', mode='sandbox', touch=True)
        page.wait_for_function('() => qaControls.frame?.self?.alive')
        side = .74 if frame(page)['self']['x'] < frame(page)['world']['width'] / 2 else .26
        next_point = {**center(board, side, .72), 'id': 43}
        accepted(page, lambda: cdp.send('Input.dispatchTouchEvent', {
            'type':'touchStart','touchPoints':[next_point],
        }), False)
        cdp.send('Input.dispatchTouchEvent', {'type':'touchEnd','touchPoints':[]})
        assert events.count('room') == 2, events
        return {'captureReleasedBeforeLift': True, 'newRoomSteeringAcknowledged': True,
                'explicitRoomAdmissions': events.count('room')}


if __name__ == '__main__':
    with app() as origin, sync_playwright() as pw, pw.chromium.launch(
        executable_path=os.environ['CHROMIUM'],
    ) as browser:
        print(json.dumps(scenario(browser, origin)),flush=True)
