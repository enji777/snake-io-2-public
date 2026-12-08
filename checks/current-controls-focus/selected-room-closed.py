"""Loopback Chromium UI, no deployment, transient synthetic room credentials."""
import json,os,sys
from hashlib import sha256
from pathlib import Path
from playwright.sync_api import expect,sync_playwright

root=(Path(sys.argv[1]).resolve() if len(sys.argv)>1 else Path(__file__).resolve().parents[2])
sys.path.insert(0,str(root/'checks/current-controls-focus'))
from run import actor,app

NOTICE='Этой комнаты больше нет в списке. Выбери другую или очисти код.'
PARTIAL='Часть комнат не удалось загрузить'
REFRESH='document.dispatchEvent(new Event("visibilitychange"))'
def exercise(browser,origin,width,touch):
    with actor(browser,origin,1280) as (host,host_events),actor(browser,origin,width,touch) as (guest,writes):
        def activate(locator):
            if touch:locator.tap()
            else:locator.press('Enter')
        def create(name,secret):
            host.locator('[name=nick]').fill('LoopbackHost')
            host.locator('#room-name').fill(name)
            host.locator('#room-access').select_option('password')
            host.locator('#room-password').fill(secret)
            with host.expect_response(lambda r:r.request.method=='POST' and r.url==origin+'/room') as admission:
                host.locator('#submit').click()
            assert admission.value.status==201
            expect(host.locator('#game')).to_be_visible()
            return admission.value.json()['room']

        old=create('Прежняя комната','test-secret-local-1')
        activate(guest.locator('#room-directory summary'))
        row=guest.locator(f'[data-room-code="{old}"]')
        expect(row).to_contain_text('Нужен пароль')
        activate(row)
        code,passbox,submit,note,clear=(guest.locator(x) for x in ('#friend-code','#room-password','#submit','#friend-code-note','#clear-friend-code'))
        expect(code).to_have_value(old)
        expect(passbox).to_be_focused()
        local_draft='synthetic-draft-only'
        passbox.fill(local_draft)
        status=guest.locator('#room-directory-status')
        expected_focus=passbox if touch else guest.locator('#room-nickname')
        if not touch:
            expected_focus.focus()
        path=origin+'/rooms'
        active={'omit':True}
        def rewrite(route):
            if not active['omit']:
                route.continue_()
                return
            source=route.fetch(max_redirects=0)
            rows=source.json()['rooms']
            assert any(row['code']==old for row in rows)
            # Directory still returned an incomplete record rather than a trustworthy absence.
            route.fulfill(response=source,json={'rooms':[{'code':old}]})
        guest.route(path,rewrite)
        guest.evaluate(REFRESH)
        expect(status).to_contain_text(PARTIAL)
        assert note.text_content()!=NOTICE
        expect(code).to_have_value(old)
        expect(passbox).to_be_visible()
        expect(passbox).to_have_value(local_draft)
        expect(expected_focus).to_be_focused()
        assert writes==[]

        host.evaluate("r=>{window.qaControlsExpectedClosedStreams=new Set(['/room/'+r+'/stream']);}",old)
        with host.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/room/'+old+'/leave')) as leaving:
            host.locator('#leave').click()
        assert leaving.value.status==200
        expect(host.locator('#lobby')).to_be_visible()
        active['omit']=False
        guest.evaluate(REFRESH)
        expect(note).to_have_text(NOTICE)
        expect(row).to_have_count(0)
        expect(code).to_have_value(old)
        expect(submit).to_be_disabled()
        expect(passbox).to_have_value('')
        expect(passbox).to_be_hidden()
        expect(clear if touch else expected_focus).to_be_focused()
        assert writes==[]

        new_secret='test-secret-local-2'
        new=create('Новая комната',new_secret)
        assert new!=old
        activate(guest.locator('#refresh-room-directory'))
        new_card=guest.locator(f'[data-room-code="{new}"]')
        expect(new_card).to_contain_text('Нужен пароль')
        activate(new_card)
        expect(code).to_have_value(new)
        expect(passbox).to_be_focused()
        expect(passbox).to_have_value('')
        assert note.text_content()!=NOTICE and writes==[]
        passbox.fill(new_secret)
        with guest.expect_response(lambda r:r.request.method=='POST' and r.url==origin+'/room') as joined:
            activate(submit)
        assert joined.value.status==201
        expect(guest.locator('#room-code')).to_have_text(new)
        expect(host.locator('#waiting-roster-list li')).to_have_count(2)
        assert writes==['room']
        return dict(width=width,newRoomOneExplicitPost=True,partialPreservesDraftAndFocus=True,removedSelectedRoomBlocked=True,
                    passwordClearedAndHidden=True,passwordFocusMovesToClear=touch,otherFocusPreserved=not touch)

with app('room-directory-fixture.mjs') as origin,sync_playwright() as pw,pw.chromium.launch(
    executable_path=os.environ['CHROMIUM'],args=['--no-proxy-server','--disable-dev-shm-usage']) as browser:
    out={'chromium':browser.version,'proof':[exercise(browser,origin,320,True),exercise(browser,origin,1280,False)],
         'clientSha256':sha256((root/'online/public/client.js').read_bytes()).hexdigest()}
    print(json.dumps(out,ensure_ascii=False))
