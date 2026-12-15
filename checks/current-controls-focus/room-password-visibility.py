"""Loopback Chromium room-password form: trusted input, synthetic players."""
import json
import os
import secrets
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from run import actor, app

BEGIN = """() => {
 const q=window.roomPasswordProbe={types:[],pastes:0};
 const real=fetch;
 window.fetch=function(url, options){
   if(String(url)==='/room'&&options?.method==='POST')
     q.types.push(document.querySelector('#room-password').type);
   return real.apply(this,arguments);
 };
 document.addEventListener('paste',event=>{
   if(event.isTrusted&&event.target.id==='friend-code')q.pastes++;
 });
}"""

def check(browser, origin, width, baseline=False):
    with actor(browser, origin, 1280) as (host, host_events), actor(browser,origin,width,width==320) as (guest,guest_events):
        host.bring_to_front()
        secret=secrets.token_urlsafe(16)
        host.locator('[name=nick]').fill('QA Owner')
        host.locator('#room-access').select_option('password')
        host_pwd=host.locator('#room-password')
        host_pwd.fill(secret)
        if not baseline:
            host.evaluate(BEGIN)
            host.locator('#room-password-toggle').press('Enter')
            expect(host_pwd).to_have_attribute('type','text')
        is_admission=lambda r:r.request.method=='POST' and urlsplit(r.url).path=='/room'
        with host.expect_response(is_admission) as created:
            host.locator('#submit').click()
        assert created.value.status==201
        room=created.value.json()['room']
        expect(host.locator('#room-code')).to_have_text(room)
        if not baseline:
            assert host.evaluate('roomPasswordProbe.types')==['password']
        guest.bring_to_front()
        guest.evaluate(BEGIN)
        guest.context.grant_permissions(['clipboard-read','clipboard-write'],origin=origin)
        press=lambda locator:locator.tap() if width==320 else locator.press('Enter')
        pwd,toggle,code,target=map(guest.locator,('#room-password','#room-password-toggle','#friend-code','#room-password-target'))
        press(guest.locator('#room-directory summary'))
        press(guest.locator(f'[data-room-code="{room}"]'))
        expect(pwd).to_be_focused()
        expect(pwd).to_have_attribute('type','password')
        expect(target).to_contain_text(room)
        wrong=secrets.token_urlsafe(17)
        pwd.fill(wrong)
        guest.evaluate('url=>navigator.clipboard.writeText(url)',origin+'/?room='+room)
        code.focus();guest.keyboard.press('Control+V')
        guest.wait_for_function('roomPasswordProbe.pastes===1')
        assert pwd.is_visible() and pwd.input_value()==wrong,'same invitation discarded the selected room password'
        expect(target).to_contain_text(room)
        assert not guest_events
        press(toggle)
        expect(pwd).to_have_attribute('type','text')
        press(guest.locator(f'[data-room-code="{room}"]'))
        assert pwd.input_value()==wrong,'reselecting the same protected room lost the draft'
        expect(pwd).to_have_attribute('type','password')
        expect(pwd).to_be_focused()
        assert not guest_events
        if baseline:
            return

        expect(toggle).to_have_accessible_name('Показать пароль')
        assert toggle.bounding_box()['height']>=44
        assert guest.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        store_before=guest.evaluate('JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage)])')
        toggle.evaluate('el=>el.click()')
        expect(pwd).to_have_attribute('type','password')
        press(toggle)
        expect(toggle).to_have_accessible_name('Скрыть пароль')
        expect(pwd).to_have_attribute('type','text')
        guest.evaluate("""() => {
          Object.defineProperty(document,'hidden',{configurable:true,value:true});
          document.dispatchEvent(new Event('visibilitychange'));delete document.hidden;
          document.dispatchEvent(new Event('visibilitychange'));
        }""")
        expect(pwd).to_have_attribute('type','password')
        assert pwd.input_value()==wrong
        assert not guest_events
        assert guest.evaluate('JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage)])')==store_before
        press(toggle)
        expect(pwd).to_have_attribute('type','text')
        with guest.expect_response(is_admission) as rejected:
            press(guest.locator('#submit'))
        assert rejected.value.status==403
        expect(guest.locator('#lobby-status')).to_have_text('Пароль не подошёл. Попробуй ещё раз.')
        expect(pwd).to_have_attribute('type','password')
        expect(pwd).to_be_focused()
        assert not pwd.input_value()
        pwd.fill(secret);press(toggle)
        expect(pwd).to_have_attribute('type','text')
        with guest.expect_response(is_admission) as joined:
            press(guest.locator('#submit'))
        assert joined.value.status==201
        expect(guest.locator('#game')).to_be_visible()
        expect(guest.locator('#room-code')).to_have_text(room)
        assert guest.evaluate('roomPasswordProbe.types')==['password','password']
        assert guest_events==['room','room'] and host_events==['room']
        return dict(width=width,realPasteRetainsSelection=True,reselectPreservesDraftAndMasks=True,onlyTrustedToggle=True,
                    masksBeforeBothSubmissionsAndOnHide=True,noToggleWrites=True,
                    wrongThenCorrectPassword=True,sameRoom=True,oneAdmittedSeat=True)

if __name__=='__main__':
    baseline=os.getenv('ROOM_PASS_BASELINE')=='1'
    with sync_playwright() as pw:
        with pw.chromium.launch(executable_path=os.environ['CHROMIUM'],
              args=['--no-proxy-server','--disable-dev-shm-usage']) as browser,app() as origin:
            print(json.dumps([check(browser,origin,w,baseline) for w in ([1280] if baseline else [320,1280])]),flush=True)
