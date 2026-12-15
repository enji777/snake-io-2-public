"""Loopback: explicit lobby actions keep working without native modal dialogs."""
import os
from playwright.sync_api import expect, sync_playwright
from run import app

with sync_playwright() as pw:
    for kind,key,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
        with getattr(pw,kind).launch(executable_path=os.environ[key]) as browser,app() as origin:
            page=browser.new_page(viewport=dict(width=width,height=740),is_mobile=True,has_touch=True)
            errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
            page.add_init_script("""Object.defineProperty(HTMLDialogElement.prototype,'showModal',{value:undefined});""")
            page.goto(origin+'/')
            page.locator('#shell-account-button').tap()
            expect(page).to_have_url(origin+'/profile')
            expect(page.locator('#auth-password')).to_be_visible()
            assert page.frames==[page.main_frame]
            page.go_back()
            expect(page.locator('#lobby')).to_be_visible()
            page.locator('#shell-classic-button').tap()
            expect(page).to_have_url(origin+'/offline')
            expect(page.locator('canvas#c')).to_be_visible()
            assert page.frames==[page.main_frame]
            page.go_back()
            expect(page.locator('#lobby')).to_be_visible()
            assert not errors,errors
            print(kind,width,'Profile and Classic standalone, browser Back restores lobby',flush=True)
