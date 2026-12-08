"""Loopback Chromium proof of the optional aim cue (not a phone test)."""
import json
import math
import os

from playwright.sync_api import expect, sync_playwright
from run import accepted, actor, app, center, facts, frame


def preferences(page):
    return page.locator('.game-options summary'), page.locator('#pref-touch-aim')


def start_training(page, touch):
    click = lambda locator: locator.tap() if touch else locator.click()
    click(page.locator('#solo'))
    expect(page.locator('#status')).to_have_text('В сети', timeout=6500)
    click(page.locator('#round-start'))
    page.wait_for_function(
        "() => qaControls.frame?.phase==='active'&&qaControls.frame.self?.alive",
        timeout=5000,
    )
    expect(page.locator('#boost')).to_be_enabled(timeout=4000)


def leave_training(page, marker, touch):
    page.evaluate("""() => {
      const room=JSON.parse(sessionStorage.getItem('snake.resume.v1'))?.room;
      (window.qaControlsExpectedClosedStreams ??= new Set()).add('/room/'+room+'/stream');
    }""")
    leave = page.locator('#leave')
    leave.tap() if touch else leave.click()
    expect(page.locator('#lobby')).to_be_visible(timeout=5000)
    expect(marker).to_be_hidden()


def aim(page, board, contact_id, y=.28):
    state = frame(page)
    right = state['self']['x'] < state['world']['width'] / 2
    return {**center(board, .75 if right else .25, y), 'id': contact_id}


def check_location(page, marker, point):
    expect(marker).to_be_visible(timeout=1200)
    page.wait_for_function("""({x,y}) => {
      const marker=document.querySelector('#touch-aim-marker');
      if(!marker||marker.hidden)return false;
      const rect=marker.getBoundingClientRect();
      return Math.abs(x-(rect.left+rect.width/2))<2&&Math.abs(y-(rect.top+rect.height/2))<2;
    }""", arg={'x': point['x'], 'y': point['y']}, timeout=1200)
    assert marker.evaluate("e => getComputedStyle(e).pointerEvents==='none'")


def mobile(browser, origin):
    with actor(browser, origin, 390, True) as (page, mutations):
        marker, board, boost = (page.locator(s) for s in ('#touch-aim-marker', '#board', '#boost'))
        summary, pref = preferences(page)
        cdp = page.context.new_cdp_session(page)

        def send(kind, points):
            cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': points})

        summary.tap()
        expect(pref).not_to_be_checked()
        summary.tap()
        start_training(page, True)
        point = aim(page, board, 11)
        mark = len(facts(page))
        accepted(page, lambda: send('touchStart', [point]), False)
        assert any(e['kind']=='pointerdown' and e['target']=='board' and e['trusted'] for e in facts(page)[mark:])
        expect(marker).to_be_hidden()
        send('touchEnd', [])
        leave_training(page, marker, True)

        summary.tap()
        pref.tap()
        expect(pref).to_be_checked()
        assert page.evaluate("JSON.parse(localStorage.getItem('snake.preferences.v1')).touchAim") is True
        page.reload(wait_until='domcontentloaded')
        summary.tap()
        expect(pref).to_be_checked()
        summary.tap()

        start_training(page, True)
        initial = aim(page, board, 21)
        shifted = aim(page, board, 21, .71)
        accepted(page, lambda: send('touchStart', [initial]), False)
        check_location(page, marker, initial)
        accepted(page, lambda: send('touchMove', [shifted]), False)
        check_location(page, marker, shifted)

        boost_point = {**center(boost), 'id': 22}
        accepted(page, lambda: send('touchStart', [shifted, boost_point]), True)
        expect(boost).to_have_attribute('aria-pressed', 'true')
        check_location(page, marker, shifted)
        before_cancel = len(facts(page))
        accepted(page, lambda: send('touchCancel', []), False)
        expect(marker).to_be_hidden()
        expect(boost).to_have_attribute('aria-pressed', 'false')
        assert any(e['kind']=='pointercancel' and e['target']=='board' and e['trusted']
                   for e in facts(page)[before_cancel:])

        pre_rotate = aim(page, board, 31)
        accepted(page, lambda: send('touchStart', [pre_rotate]), False)
        check_location(page, marker, pre_rotate)
        saved_seat = page.evaluate("sessionStorage.getItem('snake.resume.v1')")
        sent_before = mutations.copy()
        cdp.send('Emulation.setDeviceMetricsOverride', {
            'width': 844, 'height': 390, 'deviceScaleFactor': 2, 'mobile': True,
            'screenWidth': 844, 'screenHeight': 390,
            'screenOrientation': {'type': 'landscapePrimary', 'angle': 90},
        })
        page.wait_for_function('() => innerWidth===844 && innerHeight===390', timeout=5000)
        expect(marker).to_be_hidden()
        send('touchCancel', [])
        post_rotate = aim(page, board, 41, .68)
        accepted(page, lambda: send('touchStart', [post_rotate]), False)
        check_location(page, marker, post_rotate)
        send('touchEnd', [])
        expect(marker).to_be_hidden()
        assert page.evaluate("sessionStorage.getItem('snake.resume.v1')")==saved_seat
        assert mutations==sent_before, 'rotation and touch must not admit another seat or start a round'

        return dict(defaultOff=True, persistedOptIn=True, touchFollowsCssPoint=True,
                    independentBoost=True, pointerCancelClears=True, clearsOnRotation=True,
                    worksAfterRotation=True, sameSeat=True)


def mouse(browser, origin):
    with actor(browser, origin, 1280) as (page, _):
        summary, pref = preferences(page)
        marker, board = page.locator('#touch-aim-marker'), page.locator('#board')
        summary.click()
        pref.check()
        summary.click()
        start_training(page, False)
        probe = center(board, .18, .24)
        page.evaluate("""() => {
            window.qaMarkerMouse=false;
            document.querySelector('#board').addEventListener('pointermove',e=>{
                if(e.isTrusted&&e.pointerType==='mouse')window.qaMarkerMouse=true;
            });
        }""")
        accepted(page, lambda: page.mouse.move(probe['x'], probe['y']), False,
                 lambda cmd: not math.isclose(cmd['angle'], 0))
        page.mouse.down()
        expect(marker).to_be_hidden()
        page.mouse.up()
        assert page.evaluate('window.qaMarkerMouse')
        return dict(trustedMouseDoesNotDisplay=True)


if __name__ == '__main__':
    with sync_playwright() as pw, pw.chromium.launch(
        executable_path=os.environ['CHROMIUM'],
        args=['--no-proxy-server', '--disable-dev-shm-usage'],
    ) as browser, app() as origin:
        print(json.dumps({'chromium': browser.version, **mobile(browser, origin), **mouse(browser, origin)}),
              flush=True)
