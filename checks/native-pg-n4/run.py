"""N4 Chromium: mid-stream SSE stall without EOF, API up/down/up, bounded retries."""
import json
import os
from pathlib import Path
import re
import ssl
import sys
import time
import urllib.request
from playwright.sync_api import sync_playwright, expect

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent/'native-pg-accounts'))
import run as common  # noqa: E402
common.FIXTURE = HERE/'fixture.mjs'

ROOM = re.compile(r'^[A-HJ-NP-Z2-9]{6}$')
ACTIVE = re.compile(r'^\d+:\d\d$')
PASSWORD = 'only-disposable-native-n4-browser-password'
opener = None
base = None
control = None


def state(label, action='status'):
    req = urllib.request.Request(f'{base}/__qa/{label}/{action}', headers={'X-QA-Control': control})
    with opener.open(req, timeout=2) as response:
        return json.load(response)


def poll(page, read, timeout_ms=10000, label='condition'):
    deadline = time.monotonic() + timeout_ms / 1000
    while time.monotonic() < deadline:
        got = read()
        if got:
            return got
        page.wait_for_timeout(40)
    raise AssertionError(f'No {label} before deadline')


def ready(page):
    expect(page.locator('#status')).to_have_text('В сети', timeout=10000)


def api(page, want):
    actual = page.evaluate("""
      async () => {
        try {
          const r = await fetch('/health', {cache:'no-store',signal:AbortSignal.timeout(1800)});
          const j = await r.json();
          return [r.status, j.ok];
        } catch(e) { return [null,e.name]; }
      }
    """)
    assert actual == ([200, True] if want else [None, 'TypeError']), actual


def locator(page):
    return page.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1'))")


def observe_watchdog(page, peer, label, toggled):
    page.bring_to_front()
    page.evaluate("""() => {
      const byId=id=>document.getElementById(id);
      const status=byId('status');
      window.__qaN4Offline=null;
      const observer=new MutationObserver(()=>{
        if(status.textContent.trim()!=='Нет связи') return;
        window.__qaN4Offline={status:status.textContent.trim(),overlay:byId('overlay-text').textContent,
          gameVisible:!byId('game').hidden,boostDisabled:byId('boost').disabled,
          visibility:document.visibilityState};
        observer.disconnect();
      });
      observer.observe(status,{childList:true,subtree:true,characterData:true});
    }""")
    before = locator(page)
    assert sorted(before) == ['id', 'room']
    prev = state(label)
    if toggled:
        state(label, 'retry-down')
    s = state(label, 'freeze')
    f0 = s['frozen']
    assert f0['downstreamClosedAt'] is None
    assert f0['lastForwardedAt'] <= f0['freezeAt']
    api(page, True)
    if toggled:
        state(label, 'api-down')
        api(page, False)
        state(label, 'api-up')
        api(page, True)
        state(label, 'api-down')
        api(page, False)
    still = state(label)
    assert still['frozen']['downstreamClosedAt'] is None, 'fixture closed browser socket prematurely'
    ready(peer)
    try:
        page.wait_for_function('() => window.__qaN4Offline !== null', timeout=10000)
    except Exception as error:
        raise AssertionError(('offline status not observed',state(label),page.evaluate('document.visibilityState'))) from error
    edge = page.evaluate('window.__qaN4Offline')
    assert edge['status']=='Нет связи' and 'Переподключаюсь' in edge['overlay'],edge
    assert edge['gameVisible'] and edge['boostDisabled'] and edge['visibility']=='visible',edge
    f = poll(page, lambda: (x if (x := state(label)['frozen'])['downstreamClosedAt'] is not None else None),
             label='browser closure without forwarded EOF')
    assert f['heldBytes'] > 0
    assert f['upstreamClosedAt'] is not None
    assert f['freezeAt'] < f['upstreamClosedAt'] < f['downstreamClosedAt']
    watchdog_ms = f['downstreamClosedAt'] - f['lastForwardedAt']
    assert 5300 <= watchdog_ms <= 8500, watchdog_ms
    if toggled:
        # Keep the new stream and game API unavailable independently until
        # two real reconnects back off. The old half-open never forwards EOF.
        failed = poll(page, lambda: (x if (x := state(label))['retry503'] >= prev['retry503'] + 2 else None),
                      timeout_ms=5200, label='two failed reconnects with backoff')
        expect(page.locator('#status')).to_have_text('Нет связи')
        api(page, False)
        ready(peer)
        state(label, 'api-up')
        api(page, True)
        state(label, 'retry-up')
        assert failed['apiDrops'] > prev['apiDrops']
    ready(page)
    ready(peer)
    api(page, True)
    assert locator(page) == before, 'recovery allocated a different seat'
    expect(page.locator('#room-code')).to_have_text(before['room'])
    after = state(label)
    assert after['joins'] == prev['joins'] == 1, 'extra join in automatic recovery'
    assert after['openStreams'] == 1, after
    attempts = after['attempts'][len(prev['attempts']):]
    assert all(x['sameBearer'] and x['samePath'] for x in attempts), attempts
    if toggled:
        assert [x['mode'] for x in attempts] == ['503', '503', 'relay'], attempts
        t0, t1, t2 = (x['t'] for x in attempts)
        # Compare relay timestamps with the same monotonic clock. Target
        # 350/700/1400 ms backoff (client code); tolerate Chromium scheduling.
        assert 200 <= t0 - f['downstreamClosedAt'] <= 1100, attempts
        assert 500 <= t1 - t0 <= 1750, attempts
        assert 1100 <= t2 - t1 <= 2600, attempts
    else:
        assert [x['mode'] for x in attempts] == ['relay'], attempts
        assert after['apiDrops'] == prev['apiDrops']
    return {'watchdogMsAfterLastSnapshot': watchdog_ms,
            'suppressedUpstreamCloseAtMs': f['upstreamClosedAt'] - f['freezeAt'],
            'reconnectAttempts': len(attempts), 'freshJoins': after['joins']-prev['joins'],
            'apiDroppedRequests': after['apiDrops']-prev['apiDrops'],
            'authenticatedSameBearerAndPath': True, 'phaseAtFreeze': f['lastPhase'],
            'retryGapsMs': [attempts[0]['t']-f['downstreamClosedAt']]+
                           [b['t']-a['t'] for a,b in zip(attempts, attempts[1:])]} 



def accept_case(browser,toggled):
    global opener, base, control
    with common.local_fixture('n4') as (cfg, audit):
        base,control=cfg['origin'],cfg['controlKey']
        # Control client trusts only the disposable local certificate; no proxy.
        cert=Path(cfg['certPath'])
        assert cert.name=='cert.pem' and cert.parent.name=='tls'
        ssl_ctx=ssl.create_default_context(cafile=str(cert))
        opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),urllib.request.HTTPSHandler(context=ssl_ctx))
        errors=[]
        assert not state('a')['attempts'] and not state('b')['attempts']

        def open_player(label, width):
            p=browser.new_page(viewport={'width':width,'height':844},has_touch=width<500,is_mobile=width<500,
                               extra_http_headers={'X-QA-Browser':label},ignore_https_errors=True)
            p.on('pageerror',lambda e: errors.append(type(e).__name__))
            # Chromium allows the local self-signed fixture; no off-origin navigation/requests.
            p.route('**/*',lambda route:route.continue_() if route.request.url.startswith(base+'/') else route.abort())
            p.goto(base)
            p.locator('#code').fill(cfg['accessCode'])
            p.get_by_role('button',name='Войти в игру').click()
            expect(p.locator('#lobby')).to_be_visible(timeout=9000)
            common.profile(p,cfg)
            common.sign_in(p,'NativeN4Fixture'+label.upper(),PASSWORD,register=True)
            p.goto(base)
            expect(p.locator('#lobby')).to_be_visible()
            p.locator('[name=nick]').fill('N4-'+label)
            return p

        desktop,mobile=open_player('a',1280),open_player('b',390)
        desktop.locator('#room-mode').select_option('timed')
        desktop.locator('#submit').click()
        expect(desktop.locator('#room-code')).to_have_text(ROOM,timeout=8000)
        mobile.locator('[name=room]').fill(locator(desktop)['room'])
        mobile.locator('#submit').tap()
        ready(desktop)
        ready(mobile)
        desktop.locator('#round-start').click()
        for p in (desktop,mobile):
            expect(p.locator('#round-clock')).to_have_text(ACTIVE,timeout=9000)
        telemetry=observe_watchdog(desktop,mobile,'a',True) if toggled else observe_watchdog(mobile,desktop,'b',False)
        assert telemetry['phaseAtFreeze']=='active',telemetry
        for p in (desktop,mobile):
            expect(p.locator('#round-results')).to_be_visible(timeout=28000)
            wallet=poll(p,lambda: ((r if r['code']==200 and r['body']['balance']==110 else None)
                     if (r:=common.api(p,'/api/account/me')) else None),label='one paid history row')
            history=wallet['body']['recentMatches']
            assert len(history)==1 and history[0]['coins']==10 and history[0]['players']==2
        results=lambda p:[text.replace(' (ты)','') for text in p.locator('#round-results li').all_text_contents()]
        assert len(results(desktop))==2 and results(desktop)==results(mobile)
        assert state('a')['finalFingerprint'] and state('a')['finalFingerprint']==state('b')['finalFingerprint']
        assert state('a')['joins']==state('b')['joins']==1 and not errors
        for p in (desktop,mobile):
            p.context.close()
    assert audit=={'balances':[110,110],'ledger':2,'receipts':1,'settled':1},audit
    return {'watchdog':telemetry,'sameAuthoritativeFinalAndDom':True,'paid':audit}


def accept(browser):
    up=accept_case(browser,False)
    toggled=accept_case(browser,True)
    return {'chromium':browser.version,'viewports':[390,1280],'nativePostgreSQLAndHttps':True,
            'n4ApiAvailable':up,'n4ApiToggled':toggled,
            'scope':'local N4 relay; no TCP packet shaping, WAN, N1/N2 or physical phone test'}


if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM') or os.environ.get('CHROMIUM_PATH'),
                                  headless=True,args=['--disable-dev-shm-usage'])
        try:
            print(json.dumps(accept(browser),ensure_ascii=False),flush=True)
        finally:
            browser.close()
