"""DEV-11: real Chromium help, reflow and untouched quick entry controls."""
import hashlib
import json
import os
from pathlib import Path
import re
import select
import subprocess
from urllib.parse import urlparse
from playwright.sync_api import expect, sync_playwright

HERE=Path(__file__).resolve().parent
BASE=HERE.parents[1]
APP_VERSION=json.loads((BASE/'package.json').read_text())['version']
GUEST_VERSION=json.loads((BASE/'online/package.json').read_text())['version']
EXPECTED=['На время','Быстрый матч 1 на 1','Тренировка с ботами','Свободная арена','Классика']
fixture=subprocess.Popen(['node',str(HERE/'lobby-rules-fixture.mjs')],stdin=subprocess.DEVNULL,
                         stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
try:
    assert select.select([fixture.stdout],[],[],9)[0]
    origins=json.loads(fixture.stdout.readline())
    assert set(origins)=={'unified','guest','temporary'} and all(
        re.fullmatch(r'http://127\.0\.0\.1:[1-9]\d{0,4}',value) for value in origins.values())
    results=[]
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),headless=True,
                                   args=['--no-proxy-server','--disable-dev-shm-usage'])
        for flavor,width in [('unified',320),('unified',390),('unified',1366),('guest',320),('temporary',390)]:
            touch=width<400;origin=origins[flavor]
            ctx=browser.new_context(viewport={'width':width,'height':650 if touch else 840},
                has_touch=touch,is_mobile=touch,locale='ru-RU',service_workers='block')
            ctx.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
            page=ctx.new_page();actions=[];errors=[]
            page.on('pageerror',lambda _:errors.append(1))
            page.on('request',lambda r:actions.append(urlparse(r.url).path) if r.method=='POST' else None)
            assert page.goto(origin+'/',wait_until='domcontentloaded').ok
            actual=page.request.get(origin+'/style.css')
            assert actual.ok and hashlib.sha256(actual.body()).digest()==hashlib.sha256((BASE/'online/public/style.css').read_bytes()).digest()
            help_block=page.locator('#join-lesson');summary=help_block.locator('summary')
            rules=help_block.locator('.lobby-rules');badges=rules.locator('dt')
            expect(rules).to_be_hidden()
            if touch:summary.tap()
            else:
                summary.focus();expect(summary).to_be_focused();page.keyboard.press('Enter')
                expect(summary).to_be_focused()
            expect(rules).to_be_visible()
            assert badges.all_text_contents()==(EXPECTED[:-1] if flavor=='guest' else EXPECTED)
            assert page.evaluate('''() => innerWidth===document.documentElement.clientWidth &&
                      document.documentElement.scrollWidth <= innerWidth+1''')
            assert rules.evaluate('''el => [...el.querySelectorAll('dd')].every(row => row.scrollWidth<=row.clientWidth+1)''')
            label={'unified':'единая игра','guest':'гостевой онлайн','temporary':'закрытый тест'}[flavor]
            expect(rules.locator('#lobby-app-version')).to_have_text(
                f"Версия приложения: {GUEST_VERSION if flavor=='guest' else APP_VERSION} · {label}")
            timed_text=page.locator('.mode-timed')
            if flavor=='guest':
                expect(timed_text).to_contain_text('нет аккаунтов и наград')
                assert 'можно заработать монеты' not in rules.inner_text()
                expect(page.locator('#shell-classic-button')).to_have_count(0)
            else:
                expect(timed_text).to_contain_text('до входа в комнату')
                expect(rules).to_contain_text('Прогресс хранится в этом браузере')
                expect(page.locator('#shell-classic-button')).to_be_visible()
            if flavor=='temporary':
                expect(page.locator('#temporary-accounts')).to_contain_text('сбрасываются при перезапуске')
            else:
                expect(page.locator('#temporary-accounts')).to_have_count(0)
            page.locator('#room-mode').select_option('sandbox')
            expect(page.locator('.mode-sandbox')).to_be_visible()
            expect(timed_text).to_be_hidden()
            assert not actions and not errors
            if flavor=='unified' and width==320:
                with page.expect_response(lambda r:r.url==origin+'/room' and r.request.method=='POST') as admitted:
                    page.locator('#lesson-enter').tap()
                assert admitted.value.status==201 and admitted.value.json()['training'] is True
                expect(page.locator('#lobby')).to_be_hidden()
                expect(page.locator('#game')).to_be_visible()
                expect(page.locator('#round-start')).to_have_text('Начать раунд')
                assert actions.count('/room')==1 and not errors
            results.append([flavor,width,len(EXPECTED)-(flavor=='guest')])
            ctx.close()
        print(json.dumps({'chromium':browser.version,'views':results,'noJoinFromHelp':True,'oneExplicitTrainingJoin':True}))
        browser.close()
finally:
    if fixture.poll() is None:fixture.terminate()
    _,stderr=fixture.communicate(timeout=9)
    assert fixture.returncode==0,stderr
