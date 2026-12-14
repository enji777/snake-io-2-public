"""Loopback Chromium witness: duplicate foreground signals don't discard an in-flight reply."""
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
            'username': 'ReturnFixture', 'password': 'synthetic-only-testing-56'
        }).status == 201
        page = context.new_page()
        page.add_init_script("""(() => {
          const real=fetch;
          window.profileReads=0;
          window.fetch=(url,...args)=>{
            if(url==='/api/account/me')window.profileReads++;
            return real(url,...args);
          };
        })();""")
        page.goto(origin)
        expect(page.locator('#shell-player')).to_have_text('ReturnFixture')
        held = []
        def route_me(route):
            if not held:
                response = route.fetch()
                assert response.ok
                held.append((route,response))
            else:
                route.continue_()
        page.route('**/api/account/me', route_me)
        initial = page.evaluate('window.profileReads')
        with page.expect_request('**/api/account/me'):
            page.evaluate("""() => {
              dispatchEvent(new Event('focus'));
              document.dispatchEvent(new Event('visibilitychange'));
              dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
            }""")
        assert page.evaluate('window.profileReads') == initial + 1
        for _ in range(50):
            if held: break
            page.wait_for_timeout(20)
        assert len(held) == 1
        assert context.request.post(origin + '/api/account/logout', data={}).ok
        page.evaluate("dispatchEvent(new Event('online'))")
        expect(page.locator('#shell-player')).to_have_text('Гость')
        assert len(held) == 1
        stale, response = held[0]
        with page.expect_response('**/api/account/me'):
            stale.fulfill(response=response)
        expect(page.locator('#shell-player')).to_have_text('Гость')
        assert page.evaluate('window.profileReads') == initial + 2
        browser.close()
        print('Chromium 390px: one foreground GET, fresh reconnect, stale account ignored')
    finally:
        proc.terminate()
        proc.wait(timeout=5)
