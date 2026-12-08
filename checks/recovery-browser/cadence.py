"""One loopback client's test fixture omits some frames but not heartbeat."""
import json
import os
from pathlib import Path
import re
import select
import subprocess
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright


with subprocess.Popen(['node',str(Path(__file__).with_name('server.mjs'))],
                      stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True) as server:
    try:
        assert select.select([server.stdout],[],[],9)[0]
        fixture=json.loads(server.stdout.readline())
        origin=fixture['base']
        assert re.fullmatch(r'http://127\.0\.0\.1:[0-9]+',origin)
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),
                headless=True,args=['--no-proxy-server','--disable-dev-shm-usage'])
            errors=[]
            def player(name,width):
                p=browser.new_page(viewport={'width':width,'height':844},has_touch=width<400,
                    is_mobile=width<400,extra_http_headers={'X-QA-Browser':name})
                p.context.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
                p.on('pageerror',lambda _:errors.append(1))
                p.goto(origin+'/',wait_until='domcontentloaded')
                p.locator('#code').fill(fixture['code'])
                p.get_by_role('button',name='Войти в игру').click()
                expect(p.locator('#lobby')).to_be_visible()
                return p
            a,b=player('a',1280),player('b',390)
            a.locator('#quick').click()
            b.locator('#quick').tap()
            for page in (a,b):
                expect(page.locator('#round-clock')).to_have_text(re.compile(r'^\d+:\d\d$'))
                expect(page.locator('#link-quality')).to_be_empty()
            locator="JSON.parse(sessionStorage.getItem('snake.resume.v1'))"
            original=a.evaluate(locator)
            with urlopen(origin+'/__qa/a/thin',timeout=3) as reply:
                assert reply.read()==b'ok'
            note=a.locator('#link-quality')
            expect(note).to_have_text('Редкие обновления игры',timeout=4200)
            for page in (a,b):
                expect(page.locator('#status')).to_have_text('В сети')
            expect(b.locator('#link-quality')).to_be_empty()
            with urlopen(origin+'/__qa/a/normal',timeout=3) as reply:
                assert reply.read()==b'ok'
            expect(note).to_be_empty(timeout=4500)
            assert a.evaluate(locator)==original
            for page in (a,b):
                expect(page.locator('#round-results li')).to_have_count(2,timeout=24000)
            finals=lambda p:[r.replace(' (ты)','') for r in p.locator('#round-results li').all_text_contents()]
            assert finals(a)==finals(b)
            assert not errors
            print(json.dumps({'chromium':browser.version,'viewports':[1280,390],
              'sparseOnlyForAffectedClient':True,'sameSeatWithoutReconnect':True,
              'clearedAfterHealthyCadence':True,'identicalFinal':True}))
            browser.close()
    finally:
        server.terminate()
        try:
            server.wait(timeout=8)
        except subprocess.TimeoutExpired:
            server.kill()
