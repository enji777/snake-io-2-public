"""Loopback timed match in two real browsers, with synthetic ordering of one HTTP reply."""
import os
from pathlib import Path
import re
import subprocess
import sys
from playwright.sync_api import sync_playwright, expect

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'current-controls-focus'))
from run import actor, join  # noqa: E402

ENGINE = os.environ.get('SNAKE_QA_ENGINE', 'chromium')
INJECT = '''() => {
  const request = window.fetch.bind(window);
  const witness = window.qaStart = {calls: 0};
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (!url?.endsWith('/start-round')) return request(input, init);
    const error = code => new Response(JSON.stringify({error: code}), {
      status: 409, headers: {'Content-Type': 'application/json'}
    });
    if (++witness.calls === 1) return error('roster_changed');
    if (witness.calls === 2) return error('client_upgrade_required');
    const reply = await request(input, init);
    witness.realStatus = reply.status;
    await new Promise(resolve => {witness.release = resolve;});
    witness.delivered = true;
    return error('client_upgrade_required');
  };
}'''

with subprocess.Popen(['node', '--input-type=module', '-e', '''
 import {makeUnifiedServer} from './server.mjs';
 const app=makeUnifiedServer({dbPath:':memory:',roundOptions:{seconds:7,countdown:1}});
 app.listen(0,'127.0.0.1',()=>console.log(app.address().port));
 process.once('SIGTERM',()=>void app.stop());
'''], cwd=sys.argv[1], stdout=subprocess.PIPE, text=True) as server:
    try:
        origin = 'http://127.0.0.1:' + str(int(server.stdout.readline()))
        with sync_playwright() as pw:
            extra = dict(args=['--no-sandbox','--no-proxy-server','--disable-dev-shm-usage']) if ENGINE == 'chromium' else {}
            browser = getattr(pw, ENGINE).launch(executable_path=os.environ['SNAKE_QA_BROWSER'], **extra)
            with actor(browser, origin, 390, True) as (host, _), actor(browser, origin, 1280) as (peer, __):
                failed = []
                for p in (host, peer):
                    p.on('pageerror', lambda e: failed.append(str(e)))
                room = join(host, 'QAStartHost', touch=True)
                join(peer, 'QAStartPeer', friend=room)
                expect(host.locator('#round-start-roster-note')).to_contain_text('2 из 2')
                host.evaluate(INJECT)
                status, button = host.locator('#status'), host.locator('#round-start')
                button.tap()
                expect(status).to_contain_text('Состав комнаты изменился')
                expect(button).to_be_visible()
                expect(button).not_to_have_attribute('aria-disabled', 'true')
                button.tap()
                expect(host.locator('#room-refresh-client')).to_be_visible()
                expect(status).to_contain_text('версия игры устарела')
                button.tap()
                host.wait_for_function('qaStart.realStatus === 200 && typeof qaStart.release === "function"')
                for p in (host, peer):
                    expect(p.locator('#boost')).to_be_enabled()
                host.evaluate('qaStart.release()')
                host.wait_for_function('qaStart.delivered === true')
                expect(status).to_have_text('В сети', timeout=1500)
                expect(host.locator('#room-refresh-client')).to_be_hidden()
                for p in (host, peer):
                    expect(p.locator('#round-results')).to_be_visible(timeout=12000)
                    expect(p.locator('#result-reward-note')).to_have_text(re.compile('гостем', re.I))
                expect(status).to_have_text('В сети')
                results = [p.locator('#round-results li').all_text_contents() for p in (host, peer)]
                assert [line.replace(' (ты)', '') for line in results[0]] == [line.replace(' (ты)', '') for line in results[1]]
                assert host.evaluate('qaStart.calls') == 3  # two injected rejections, one server write
                assert not failed, failed
                print(f'{ENGINE}: same-lobby rejection visible; delayed upgrade after real two-client start ignored; both guest finals visible')
            browser.close()
    finally:
        server.terminate()
        assert server.wait(timeout=10) == 0
