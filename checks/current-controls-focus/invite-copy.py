"""Loopback clipboard and manual invitation with two Chromium clients."""
import json
import os
from urllib.parse import urlparse, parse_qs

from playwright.sync_api import expect, sync_playwright
from run import actor, app, join


with sync_playwright() as pw:
    with app() as origin:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),
            headless=True,args=['--disable-dev-shm-usage','--no-proxy-server'])
        with actor(browser, origin, 1280) as (desktop, _):
            desktop.context.grant_permissions(['clipboard-read','clipboard-write'],origin=origin)
            desktop.goto(origin+'/?from=strip-me#local',wait_until='domcontentloaded')
            join(desktop,'ClipHost')
            code=desktop.locator('#room-code').inner_text()
            desktop.locator('#share').click()
            expect(desktop.locator('#invite-status')).to_have_text('Ссылка скопирована.')
            expect(desktop.locator('#share')).to_have_text('Скопировано')
            expect(desktop.locator('#status')).to_have_text('В сети')
            expect(desktop.locator('#invite-fallback')).to_be_hidden()
            link=desktop.evaluate('navigator.clipboard.readText()')
            assert link==origin+'/?room='+code and parse_qs(urlparse(link).query)=={'room':[code]}
            expect(desktop.locator('#share')).to_have_text('Скопировать ссылку',timeout=6500)
            with actor(browser, origin, 390, touch=True) as (mobile, _):
                mobile.goto(link,wait_until='domcontentloaded')
                expect(mobile.locator('#friend-code')).to_have_value(code)
                join(mobile,'ClipGuest',friend=code,touch=True)
                mobile.evaluate("""() => Object.defineProperty(navigator,'clipboard',{value:{
                  writeText:()=>new Promise(resolve=>{window.finishCopyForFixture=resolve;})
                }})""")
                mobile.locator('#share').tap()
                invite=mobile.locator('#invite-link')
                expect(invite).to_be_focused(timeout=5000)
                expect(invite).to_have_value(link)
                assert invite.evaluate('el=>el.selectionStart===0 && el.selectionEnd===el.value.length')
                assert mobile.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
                expect(mobile.locator('#status')).to_have_text('В сети')
                mobile.evaluate('window.finishCopyForFixture()')
                expect(mobile.locator('#invite-fallback')).to_be_visible()
                expect(mobile.locator('#invite-status')).to_be_empty()
                mobile.evaluate("""() => {
                  navigator.clipboard.writeText = async url => {window.copiedInvite = url;};
                }""")
                mobile.locator('#share').tap()
                expect(mobile.locator('#invite-status')).to_have_text('Ссылка скопирована.')
                expect(mobile.locator('#invite-fallback')).to_be_hidden()
                expect(invite).to_have_value('')
                expect(mobile.locator('#share')).to_have_attribute('aria-expanded','false')
                assert mobile.evaluate('window.copiedInvite') == link
                mobile.evaluate("""() => {
                  navigator.clipboard.writeText = async () => {throw Error('clipboard unavailable');};
                }""")
                mobile.locator('#share').tap()
                expect(invite).to_be_focused()
                expect(invite).to_have_value(link)
                mobile.keyboard.press('Escape')
                expect(mobile.locator('#invite-fallback')).to_be_hidden()
                expect(mobile.locator('#share')).to_be_focused()
        print(json.dumps({'chromium':browser.version,'viewports':[1280,390],
          'nativeClipboardReadback':True,'sameRoom':True,'connectionStatePreserved':True,
          'pendingClipboardManualFallback':True,'lateCompletionIgnored':True,'focusRestored':True}))
        browser.close()
