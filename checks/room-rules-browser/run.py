"""Read real directory facts before joining, then emulate an older read response."""
import os
import re
import subprocess
import sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

ENGINE = os.environ.get('SNAKE_QA_ENGINE', 'chromium')
WIDTH = int(sys.argv[2]) if len(sys.argv)>2 else 390
SOURCE = sys.argv[1]
with subprocess.Popen(['node', '--input-type=module', '-e', '''
 import {makeUnifiedServer} from './server.mjs';
 const app=makeUnifiedServer({dbPath:':memory:',roundOptions:{seconds:12.25}});
 app.listen(0,'127.0.0.1',()=>console.log(app.address().port));
 process.once('SIGTERM',()=>void app.stop());
'''], cwd=SOURCE, stdout=subprocess.PIPE, text=True) as server:
    try:
        origin = 'http://127.0.0.1:' + str(int(server.stdout.readline()))
        with sync_playwright() as pw:
            extra = dict(args=['--no-sandbox','--no-proxy-server','--disable-dev-shm-usage']) if ENGINE=='chromium' else {}
            browser = getattr(pw,ENGINE).launch(executable_path=os.environ['SNAKE_QA_BROWSER'],**extra)
            context = browser.new_context(viewport=dict(width=WIDTH,height=844),has_touch=WIDTH<500,service_workers='block')
            def create(data):
                res=context.request.post(origin+'/room',data=data)
                assert res.status==201,res.status
                return res.json()['room']
            timed=create(dict(mode='timed',roomAccess='open',roomName='Короткие раунды',arena='ice',nick='QAHost'))
            sandbox=create(dict(mode='sandbox',roomAccess='password',roomPassword='synthetic-room',roomName='Катанка без таймера',nick='QASandbox'))
            private=create(dict(mode='timed',roomName='Скрытая',nick='QAPrivate'))
            rows=context.request.get(origin+'/rooms').json()['rooms']
            assert {row['code'] for row in rows}=={timed,sandbox}
            assert next(row for row in rows if row['code']==timed)['roundDurationMs']==12240
            assert 'roundDurationMs' not in next(row for row in rows if row['code']==sandbox)
            old=[{key:value for key,value in row.items() if key!='roundDurationMs'} for row in rows]
            bad=[dict(row,roundDurationMs='not a duration') for row in old]
            fixture={'mode':'real'}
            def intercept(route):
                url=urlparse(route.request.url)
                if f'{url.scheme}://{url.netloc}'!=origin:
                    return route.abort()
                if url.path=='/rooms' and fixture['mode']!='real':
                    return route.fulfill(json={'rooms':old if fixture['mode']=='legacy' else bad})
                return route.continue_()
            context.route('**/*',intercept)
            page=context.new_page()
            errors=[]; posts=[]
            page.on('pageerror',lambda error:errors.append(str(error)))
            page.on('request',lambda r:posts.append(r.method) if r.url==origin+'/room' and r.method=='POST' else None)
            page.goto(origin+'/',wait_until='domcontentloaded')
            page.locator('#room-directory summary').click()
            short=page.locator(f'button[data-room-code="{timed}"]')
            endless=page.locator(f'button[data-room-code="{sandbox}"]')
            expect(short).to_contain_text('На время · до 12,24 с · Лёд')
            expect(endless).to_contain_text('Свободная арена · без таймера и монет')
            expect(page.locator(f'button[data-room-code="{private}"]')).to_have_count(0)
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
            short.focus()
            for variant in ('legacy','malformed','real'):
                fixture['mode']=variant
                refresh=page.locator('#refresh-room-directory')
                with page.expect_response(lambda r:r.url==origin+'/rooms'):
                    refresh.evaluate('el=>el.click()')
                if variant=='real':
                    expect(short).to_contain_text('до 12,24 с')
                else:
                    expect(short).to_have_text(re.compile('На время · Лёд'))
                    expect(short).not_to_contain_text('до 12,24 с')
                expect(short).to_be_focused()
                expect(short).not_to_have_attribute('aria-disabled','true')
            assert posts==[]
            endless.click()
            expect(page.locator('input[name="roomPassword"]')).to_be_focused()
            assert posts==[]
            with page.expect_response(lambda r:r.url==origin+'/room' and r.request.method=='POST') as admitted:
                short.click()
            assert admitted.value.status==201 and admitted.value.json()['room']==timed
            expect(page.locator('#status')).to_have_text('В сети')
            assert posts==['POST'] and not errors,(posts,errors)
            print(f'{ENGINE} {WIDTH}px: live rounded tick budget, sandbox no timer/coins, legacy and invalid optional metadata do not block join; password room remains protected')
            context.close()
            browser.close()
    finally:
        server.terminate()
        assert server.wait(timeout=10)==0
