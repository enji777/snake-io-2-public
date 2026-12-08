"""Verify real lobby navigation, focus, and one explicit admission."""
import os
import subprocess
import sys
from playwright.sync_api import sync_playwright,expect

ENGINE=os.environ.get('SNAKE_QA_ENGINE','chromium')
WIDTH=int(sys.argv[2]) if len(sys.argv)>2 else 390
with subprocess.Popen(['node','--input-type=module','-e','''
 import {makeUnifiedServer} from './server.mjs';
 const app=makeUnifiedServer({dbPath:':memory:'});
 app.listen(0,'127.0.0.1',()=>console.log(app.address().port));
 process.once('SIGTERM',()=>void app.stop());
'''],cwd=sys.argv[1],stdout=subprocess.PIPE,text=True) as server:
    try:
        origin='http://127.0.0.1:'+str(int(server.stdout.readline()))
        with sync_playwright() as pw:
            extra=dict(args=['--no-sandbox','--no-proxy-server','--disable-dev-shm-usage']) if ENGINE=='chromium' else {}
            browser=getattr(pw,ENGINE).launch(executable_path=os.environ['SNAKE_QA_BROWSER'],**extra)
            context=browser.new_context(viewport=dict(width=WIDTH,height=844),has_touch=WIDTH<500,service_workers='block')
            context.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
            seeded=context.request.post(origin+'/room',data=dict(mode='timed',roomAccess='password',roomPassword='synthetic-code',nick='QAStageHost'))
            assert seeded.status==201
            code=seeded.json()['room']
            page=context.new_page()
            errors=[];posts=[]
            page.on('pageerror',lambda e:errors.append(str(e)))
            page.on('request',lambda r:posts.append(r.method) if r.url==origin+'/room' and r.method=='POST' else None)
            page.goto(origin+'/',wait_until='domcontentloaded')
            jump=page.locator('#arcade-room-jump')
            heading=page.locator('#room-editor-title')
            nick=page.locator('#room-nickname')
            friend=page.locator('#friend-code')
            password=page.locator('input[name="roomPassword"]')
            summary=page.locator('#room-directory summary')
            switch=page.locator('#room-mode')
            jump.press('Enter')
            expect(heading).to_be_focused()
            assert heading.evaluate("el=>el.tagName==='H2'&&el.getBoundingClientRect().bottom<=innerHeight+1")
            if WIDTH>=500:
                page.keyboard.press('Tab')
                expect(nick).to_be_focused()
            nick.fill('QADraftPlayer')
            friend.fill(code[:3])
            jump.click()
            expect(friend).to_be_focused()
            expect(friend).to_have_value(code[:3])
            summary.click()
            page.locator('#room-directory-code').click()
            expect(friend).to_be_focused()
            expect(friend).to_have_value(code[:3])
            summary.click()
            page.locator(f'button[data-room-code="{code}"]').click()
            expect(password).to_be_focused()
            password.fill('local-kept-until-create')
            jump.click()
            expect(friend).to_be_focused()
            expect(friend).to_have_value(code)
            expect(password).to_have_value('local-kept-until-create')
            page.locator('#room-directory-create').click()
            expect(switch).to_be_focused()
            expect(nick).to_have_value('QADraftPlayer')
            expect(friend).to_have_value('')
            expect(password).to_have_value('')
            expect(password).to_be_hidden()
            assert not posts and not errors,(posts,errors)
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
            with page.expect_response(lambda r:r.url==origin+'/room' and r.request.method=='POST') as admitted:
                page.locator('#submit').click()
            assert admitted.value.status==201 and admitted.value.json()['room']!=code
            expect(page.locator('#status')).to_have_text('В сети')
            assert posts==['POST'] and not errors,(posts,errors)
            print(f'{ENGINE} {WIDTH}px: heading/code/mode focus, nickname and code draft preserved as appropriate; only explicit Create admitted')
            context.close()
            browser.close()
    finally:
        server.terminate()
        assert server.wait(timeout=10)==0
