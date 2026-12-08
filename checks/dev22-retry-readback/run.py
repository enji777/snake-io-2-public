"""A real Chromium proof of the unmounted, read-only retry readback mock."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import select
import subprocess
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright,expect

HERE=Path(__file__).resolve().parent
CASES={
    'committed':('Повтор принят.','Запись в очереди; повтор уже доступен.'),
    'recorded':('Ранее уже подтверждено: повтор принят.','Запись сейчас заблокирована; требуется разбор.'),
    'settled':('Повтор отклонён: запись уже обработана.','Запись обработана.'),
    'notBlocked':('Повтор отклонён: запись не заблокирована.','Запись в очереди; время повтора ещё не наступило.'),
    'lost':('Решение по запросу не подтверждено.','Текущее состояние записи неизвестно.'),
    'unknown':('Решение по запросу не подтверждено.','Запись в очереди; повтор уже доступен.'),
}


@contextmanager
def local():
    p=subprocess.Popen(['node',str(HERE/'serve.mjs'),'--owned-ui-only'],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    try:
        assert select.select([p.stdout],[],[],8)[0],'mock startup deadline'
        port=int(p.stdout.readline().strip());assert 1024<=port<=65535
        yield f'http://127.0.0.1:{port}'
    finally:
        if p.poll() is None:p.terminate()
        _,err=p.communicate(timeout=6)
        assert p.returncode==0 and not err,'mock fixture did not stop cleanly'


def check(browser,origin,width):
    context=browser.new_context(viewport={'width':width,'height':650},has_touch=width<400,is_mobile=width<400,
                                service_workers='block')
    requests=[];errors=[];outside=[]
    context.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/')
                  else (outside.append(urlparse(route.request.url).scheme),route.abort()))
    p=context.new_page()
    p.on('request',lambda r:requests.append((r.method,urlparse(r.url).path)))
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.on('console',lambda msg:errors.append(msg.text) if msg.type=='error' else None)
    try:
        response=p.goto(origin+'/',wait_until='networkidle')
        csp=response.header_value('content-security-policy')
        assert "connect-src 'none'" in csp and "form-action 'none'" in csp
        assert p.evaluate('() => document.documentElement.scrollWidth===document.documentElement.clientWidth')
        assert p.locator('#preview').bounding_box()['height']>=44
        confirm=p.locator('#confirm')
        preview=p.locator('#preview')
        heading=p.locator('#heading')
        approval=p.locator('#accept')
        def counts():return p.evaluate('() => readbackFixtureCounts()')
        def open_dialog():
            preview.focus()
            p.keyboard.press('Enter')
            expect(confirm).to_be_visible()
            expect(p.locator('#cancel')).to_be_focused()
        open_dialog()
        p.keyboard.press('Escape')
        expect(confirm).to_be_hidden()
        expect(preview).to_be_focused()
        assert counts()=={'simulations':0,'readbacks':0}
        for i,(scenario,(command,event)) in enumerate(CASES.items(),start=1):
            p.locator('#case').select_option(scenario)
            open_dialog()
            box=confirm.bounding_box()
            assert box['x']>=0 and box['x']+box['width']<=width+1
            p.keyboard.press('Tab')
            expect(approval).to_be_focused()
            p.keyboard.press('Enter')
            expect(p.locator('#confirm-progress')).to_be_focused()
            expect(approval).to_be_disabled()
            # Repeated keyboard input and two attempted reentrant submissions
            # while the original simulated action is pending.
            p.keyboard.press('Enter')
            p.locator('#choice').evaluate("""form => {
              form.dispatchEvent(new Event('submit',{cancelable:true,bubbles:true}));
              form.dispatchEvent(new Event('submit',{cancelable:true,bubbles:true}));
            }""")
            expect(confirm).to_be_hidden()
            expect(heading).to_be_focused()
            expect(p.locator('#command')).to_have_text(command)
            expect(p.locator('#event')).to_have_text(event)
            expect(preview).to_be_disabled()
            assert counts()['simulations']==i
            if scenario=='lost':
                expect(p.locator('#progress')).to_contain_text('ответ потерян')
                expect(p.locator('#readback')).to_be_visible()
                p.wait_for_timeout(225)
                assert counts()=={'simulations':i,'readbacks':0}
                p.locator('#readback').focus()
                p.keyboard.press('Enter')
                p.keyboard.press('Enter')
                expect(p.locator('#readback')).to_be_hidden()
                expect(heading).to_be_focused()
                expect(p.locator('#command')).to_have_text('Ранее уже подтверждено: повтор принят.')
                expect(p.locator('#event')).to_have_text('Запись в очереди; время повтора ещё не наступило.')
                expect(p.locator('#progress')).to_contain_text('Новый запрос не отправлялся')
                assert counts()=={'simulations':i,'readbacks':1}
            else:
                expect(p.locator('#readback')).to_be_hidden()
            if scenario=='unknown':
                # Neither seeing a queued event nor a late generic render
                # confirms an unknown request or offers automatic retry.
                expect(p.locator('#command')).not_to_contain_text('принят')
                p.wait_for_timeout(225)
                assert counts()=={'simulations':i,'readbacks':1}
        assert not errors and not outside,(errors,outside)
        assert {method for method,path in requests}=={'GET'}
        assert {path for method,path in requests}<={'/','/style.css','/browser.js','/samples.js','/favicon.ico'}
        return {'viewport':width,'scenarios':len(CASES),'escapeRestoresFocus':True,'resultFocus':True,
            'simulationsAfterGuard':counts()['simulations'],'manualReadbacksAfterGuard':counts()['readbacks'],
            'httpMutations':0,'liveReads':0,'unexpectedBrowserErrors':0}
    finally:context.close()


if __name__=='__main__':
    with local() as origin,sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),headless=True,args=['--disable-dev-shm-usage'])
        checks=[check(browser,origin,width) for width in (320,1280)]
        print(json.dumps({'chromium':browser.version,'scope':'unmounted static read-only mock only','checks':checks}))
        browser.close()
