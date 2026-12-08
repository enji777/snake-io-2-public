"""Actual Chromium lobby race witness on an owned loopback test fixture."""
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import sys
from playwright.sync_api import expect,sync_playwright

root=(Path(sys.argv[1]).resolve() if len(sys.argv)>1 else Path(__file__).resolve().parents[2])
sys.path.insert(0,str(root/'checks/current-controls-focus'))
from run import actor,app

REFRESH='document.dispatchEvent(new Event("visibilitychange"))'
DOOR='local-selector-test-only'
NOTICE=re.compile('раунд.*начал.*|раунд уже идёт',re.I)
NORMAL='Войти в комнату'
QUEUE='Записаться на следующий раунд'

def exercise(browser,origin,width,touch):
    with actor(browser,origin,1280) as (host,_), actor(browser,origin,1280) as (opponent,_), \
         actor(browser,origin,width,touch) as (guest,writes), actor(browser,origin,1280) as (booking,booking_events):
        def activate(target,with_touch=False):
            if with_touch:target.tap()
            else:target.press('Enter')
        def admission(page,button,with_touch=False):
            with page.expect_response(lambda r:r.request.method=='POST' and r.url==origin+'/room') as reply:
                activate(button,with_touch)
            response=reply.value
            assert response.status==201,response.status
            expect(page.locator('#game')).to_be_visible(timeout=5000)
            return response
        def catalogue(page,room,with_touch=False):
            activate(page.locator('#room-directory summary'),with_touch)
            row=page.locator(f'[data-room-code="{room}"]')
            expect(row).to_contain_text('Защищённая комната')
            return row
        host.locator('[name=nick]').fill('LoopbackHost')
        host.locator('#room-name').fill('Защищённая комната')
        host.locator('#room-access').select_option('password')
        host.locator('#room-password').fill(DOOR)
        room=admission(host,host.locator('#submit')).json()['room']
        opponent.locator('[name=nick]').fill('LoopbackPlayer')
        other_card=catalogue(opponent,room)
        activate(other_card)
        opponent.locator('#room-password').fill(DOOR)
        admission(opponent,opponent.locator('#submit'))
        expect(host.locator('#waiting-roster-list li')).to_have_count(2)
        guest.locator('[name=nick]').fill('WatchLocal')
        guest_row=catalogue(guest,room,touch)
        expect(guest_row).to_contain_text('Нужен пароль')
        activate(guest_row,touch)
        pwd,submit,note=map(guest.locator,('#room-password','#submit','#friend-code-note'))
        expect(pwd).to_be_focused()
        pwd.fill(DOOR)
        expect(submit).to_have_text(NORMAL)
        expect(submit).to_be_enabled()
        assert writes==[]
        booking.locator('[name=nick]').fill('QueueLocal')
        booking_row=catalogue(booking,room)
        activate(booking_row)
        booking_password=booking.locator('#room-password')
        booking_password.fill(DOOR)
        assert not booking_events
        expect(host.locator('#waiting-roster-list .waiting-roster-link')).to_have_count(0)
        with host.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/start-round')) as reply:
            host.locator('#round-start').click()
        assert reply.value.status==200
        host.wait_for_function("() => qaControls.frame?.phase==='active'")
        guest.evaluate(REFRESH)
        expect(guest_row).to_contain_text('На следующий раунд')
        expect(note).to_have_text(NOTICE)
        expect(note).to_contain_text('На следующий раунд')
        expect(submit).to_be_disabled()
        expect(pwd).to_be_visible()
        expect(pwd).to_be_focused()
        expect(pwd).to_have_value(DOOR)
        assert writes==[]
        # Native Enter on the password must not bypass the disabled join.
        pwd.press('Enter')
        assert writes==[]
        expect(guest.locator('#lobby')).to_be_visible()

        # Separate visitor explicitly reselects the current card and books.
        booking.evaluate(REFRESH)
        expect(booking_row).to_contain_text('На следующий раунд')
        activate(booking_row)
        booking_submit=booking.locator('#submit')
        expect(booking_submit).to_have_text(QUEUE)
        expect(booking_password).to_be_focused()
        expect(booking_password).to_have_value(DOOR)
        expect(booking_password).to_have_attribute('type','password')
        assert booking_events==[]
        queued=admission(booking,booking_submit)
        assert queued.request.post_data_json.get('nextRound') is True
        expect(booking.locator('#queued-next-round')).to_be_visible(timeout=4000)
        assert booking_events==['room']
        assert writes==[]
        expect(host.locator('#round-results li')).to_have_count(2,timeout=14000)
        guest.evaluate(REFRESH)
        expect(guest_row).to_contain_text('Нужен пароль')
        expect(guest_row).not_to_contain_text('На следующий раунд')
        expect(submit).to_be_enabled()
        expect(submit).to_have_text(NORMAL)
        expect(pwd).to_have_value(DOOR)
        expect(pwd).to_be_focused()
        assert writes==[]
        joined=admission(guest,submit,touch)
        assert 'nextRound' not in joined.request.post_data_json
        assert writes==['room']
        expect(guest.locator('#room-code')).to_have_text(room)
        return dict(width=width,roundStartBlocksStaleNormalJoin=True,draftAndFocusRetained=True,
                    passwordEnterCannotBypass=True,noAutoAdmission=True,confirmedFinishRestoresNormalJoin=True,
                    normalJoinHadNoNextRound=True,explicitQueueKeepsDraftAndStillRequiresConfirmation=True,firstFinalExcludesVisitors=True)
with app('room-next-fixture.mjs') as origin,sync_playwright() as pw,pw.chromium.launch(
    executable_path=os.environ['CHROMIUM'],args=['--no-proxy-server','--disable-dev-shm-usage']) as browser:
    out={'chromium':browser.version,'proof':[exercise(browser,origin,320,True),exercise(browser,origin,1280,False)],
         'clientSha256':sha256((root/'online/public/client.js').read_bytes()).hexdigest()}
    print(json.dumps(out,ensure_ascii=False))
