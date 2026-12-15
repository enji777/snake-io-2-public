"""Loopback browser: retain confirmed same-filter rows, never rows for another filter."""
from pathlib import Path
import os, subprocess
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlsplit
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
        engine = os.getenv('QA_BROWSER', 'chromium')
        executable = os.environ.get(engine.upper())
        browser = getattr(pw, engine).launch(executable_path=executable)
        page = browser.new_page(viewport={'width': 390, 'height': 800}, has_touch=True, is_mobile=True)
        replies = [('week', 'Initial Pilot'), ('week', None), ('week', 'Initial Pilot'),
                   ('week', 'Refreshed Pilot'), ('day', None), ('day', 'Daily Pilot')]
        received = []
        def leaderboard(route):
            period = parse_qs(urlsplit(route.request.url).query)['period'][0]
            idx = len(received)
            assert idx < len(replies) and replies[idx][0] == period
            received.append(period)
            pilot = replies[idx][1]
            if pilot is None:
                route.fulfill(status=503, json={'error': 'synthetic_unavailable'})
            else:
                route.fulfill(json={'rows': [
                    {'place': 1, 'name': pilot, 'wins': 2, 'best': 7, 'matches': 3}
                ]})
        page.route('**/api/account/leaderboard?*', leaderboard)
        page.goto(origin + '/leaderboard')
        rows, status, retry = page.locator('#rows'), page.locator('#status'), page.locator('#leaderboard-retry')
        expect(rows).to_contain_text('Initial Pilot')
        rows.locator('tr').evaluate('row => { window.confirmedLeaderRow=row; }')
        def foreground():
            page.evaluate("""() => {
              const real=Date.now.bind(Date); Date.now=()=>real()+16000;
              document.dispatchEvent(new Event('visibilitychange'));
            }""")
        foreground()
        expect(retry).to_be_visible()
        expect(status).to_contain_text('Показаны последние загруженные результаты')
        expect(rows).to_contain_text('Initial Pilot')
        page.evaluate("window.dispatchEvent(new Event('online'))")
        expect(retry).to_be_hidden()
        expect(status).to_be_hidden()
        expect(rows).to_contain_text('Initial Pilot')
        assert rows.locator('tr').evaluate('row => row===window.confirmedLeaderRow'), 'same data recreated the row'
        foreground()
        expect(rows).to_contain_text('Refreshed Pilot')
        assert received == ['week'] * 4
        page.locator('#period button[data-value=day]').click()
        expect(retry).to_be_visible()
        expect(status).not_to_contain_text('Показаны последние')
        expect(rows.locator('tr')).to_have_count(0)
        retry.click()
        expect(rows).to_contain_text('Daily Pilot')
        expect(page.locator('#period button[data-value=day]')).to_be_focused()
        assert received == [x[0] for x in replies]
        browser.close()
        print(engine + ' 390px: same-filter rows retained on failure and identical refresh, changed data replaced, filter switch cleared')
    finally:
        proc.terminate()
        proc.wait(timeout=5)
