"""Non-game HTTP 401 during an uncertain write must not erase the draft."""
from pathlib import Path
import os, subprocess
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[2]
with TemporaryDirectory() as work, sync_playwright() as pw:
    fixture = """import {makeUnifiedServer} from './server.mjs';
const s=makeUnifiedServer({dbPath:process.argv[1]});
s.listen(0,'127.0.0.1',()=>console.log(s.address().port));"""
    proc = subprocess.Popen(
        ['node', '--input-type=module', '-e', fixture, str(Path(work) / 'qa.sqlite')],
        cwd=root, text=True, stdout=subprocess.PIPE,
    )
    try:
        origin = 'http://127.0.0.1:' + str(int(proc.stdout.readline()))
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'), args=['--no-sandbox'])
        context = browser.new_context(viewport={'width': 390, 'height': 800}, has_touch=True, is_mobile=True)
        assert context.request.post(origin + '/api/account/register', data={
            'username': 'ProxyFixture', 'password': 'synthetic-only-testing-43'
        }).status == 201
        page = context.new_page()
        page.goto(origin)
        expect(page.locator('#shell-player')).to_have_text('ProxyFixture')
        def unavailable(route):
            route.fulfill(status=401, content_type='text/html', body='<p>Gateway unavailable</p>')
        page.route('**/api/account/me', unavailable)
        page.evaluate("window.dispatchEvent(new Event('online'))")
        expect(page.locator('#shell-account-status')).to_contain_text('временно недоступен')
        expect(page.locator('#shell-player')).to_have_text('ProxyFixture')
        page.unroute('**/api/account/me', unavailable)
        page.evaluate("window.dispatchEvent(new Event('online'))")
        expect(page.locator('#shell-account-status')).to_have_text('')
        page.goto(origin + '/progress')
        draft = page.locator('#name')
        expect(draft).to_be_visible()
        draft.fill('Pilot draft')
        balance = int(page.locator('#balance').inner_text())
        writes = []
        def lost_reply(route):
            writes.append(route.request.method)
            assert route.fetch().ok
            unavailable(route)
        page.route('**/api/account/daily', lost_reply)
        page.locator('#daily').click()
        expect(page.locator('#progress-retry')).to_be_visible()
        page.locator('#progress-retry').click()
        expect(draft).to_have_value('Pilot draft')
        expect(page.locator('#balance')).to_have_text(str(balance + 15))
        assert writes == ['POST']
        browser.close()
        print('Chromium 390px: identity preserved; reward settled once; nickname draft kept')
    finally:
        proc.terminate()
        proc.wait(timeout=5)
