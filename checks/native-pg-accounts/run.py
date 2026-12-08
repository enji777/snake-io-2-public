"""Isolated real Chromium acceptance; only a disposable loopback native PG fixture."""
import json
import os
import re
import subprocess
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

FIXTURE = Path(__file__).with_name("fixture.mjs")
PRIMARY, PEER = "NativeBrowserAlice", "NativeBrowserBob"
ORIGINAL, NEW, PEER_PASSWORD = "only-fixture-original-931", "only-fixture-changed-593", "only-fixture-other-537"


@contextmanager
def local_fixture(mode):
    p = subprocess.Popen(["node", str(FIXTURE), mode], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                         stderr=subprocess.PIPE, text=True)
    completed = False
    try:
        try:
            cfg = json.loads(p.stdout.readline())
        except (json.JSONDecodeError, KeyError) as e:
            status = p.wait(timeout=10)
            error = p.stderr.read().strip()
            raise RuntimeError(f"Local fixture startup failed ({status}): {error}") from e
        parsed = urlparse(cfg["origin"])
        assert parsed.scheme == "https" and parsed.hostname == "127.0.0.1" and parsed.port
        assert not parsed.path and len(cfg["accessCode"]) == 48
        audit = {}
        yield cfg, audit
        stdout, stderr = p.communicate(input="done\n", timeout=12)
        if p.returncode:
            raise RuntimeError(f"Fixture audit failed ({p.returncode}): {stderr.strip()}")
        audit.update(json.loads(stdout.strip()))
        completed = True
    finally:
        if not completed and p.poll() is None:
            p.terminate()
            try:
                p.communicate(timeout=10)
            except subprocess.TimeoutExpired:
                p.kill()
                p.communicate()


def api(p, path, body=None, headers=None):
    return p.evaluate("""async ({path,body,headers}) => {
        const res=await fetch(path,{method:body===null?'GET':'POST',cache:'no-store',credentials:'same-origin',
          headers:{...(body===null?{}:{'content-type':'application/json'}),...headers},
          body:body===null?undefined:JSON.stringify(body)});
        const type=res.headers.get('content-type')||'';
        return {code:res.status,body:type.startsWith('application/json') ? await res.json() : null};
    }""", {"path": path, "body": body, "headers": headers or {}})


def step(p, selector, text=None):
    item = p.locator(selector)
    expect(item).to_be_visible(timeout=9000)
    if text is not None:
        expect(item).to_contain_text(text, timeout=9000)
    return item


def player(browser, cfg, width):
    p = browser.new_page(viewport={"width": width, "height": 844}, has_touch=width < 400,
                         is_mobile=width < 400, accept_downloads=True, ignore_https_errors=True)
    p.goto(cfg["origin"], wait_until="domcontentloaded")
    step(p, '#code').fill(cfg["accessCode"])
    p.get_by_role('button', name='Войти в игру').click()
    step(p, '#lobby')
    return p


def profile(p, cfg):
    p.goto(cfg["origin"] + '/profile', wait_until="domcontentloaded")
    return p


def sign_in(p, username, password, register=False, valid=True):
    step(p, '#auth input[name=username]').fill(username)
    p.locator('#auth input[name=password]').fill(password)
    action = "register" if register else "login"
    with p.expect_response(lambda r: r.url.endswith('/api/account/' + action)) as sent:
        step(p, f'#auth button[value={action}]').click()
    if valid:
        assert sent.value.status == (201 if register else 200), sent.value.status
        step(p, '#nick', username)
    else:
        assert sent.value.status in (400, 401, 403)
        step(p, '#auth')


def claim(p, code, new, success):
    step(p, '#recovery-open-reset').click()
    fields = {'username': PRIMARY, 'code': code, 'newPassword': new, 'confirmPassword': new}
    for key, value in fields.items():
        step(p, f'#recovery-reset input[name={key}]').fill(value)
    step(p, '#recovery-reset button[type=submit]').click()
    if success:
        step(p, '#recovery-notice', 'Пароль изменён')
        expect(p.locator('#recovery-dialog')).not_to_be_visible()
    else:
        step(p, '#recovery-form-status', 'Не удалось восстановить пароль')
        step(p, '#recovery-close').click()


def check_export(p, password, name, balance, item, count, forbidden):
    field = step(p, '#account-export input[name=currentPassword]')
    field.fill(password)
    with p.expect_download(timeout=12000) as ready:
        step(p, '#account-export button[type=submit]').click()
    download = ready.value
    assert download.suggested_filename == 'snake-account-export-v1.json'
    raw = Path(download.path()).read_bytes()
    assert 0 < len(raw) <= 32768
    assert all(value.encode() not in raw for value in forbidden)
    doc = json.loads(raw)
    assert set(doc) == {'schema','version','asOf','scope','omitted','profile','inventory','settledMatchHistory'}
    assert doc['schema'] == 'own-account-export-v1' and doc['version'] == 1
    assert doc['profile'] == {'name': name, 'balance': balance, 'equipped': item}
    assert [row['item'] for row in doc['inventory']] == ([] if item is None else [item])
    h = doc['settledMatchHistory']
    assert len(h['rows']) == count
    for row in h['rows']:
        assert set(row) <= {'finishedAt','arena','cause','players','rank','score','coins','rewardStatus'}
        assert row['coins'] == 10 and row['players'] == 2
    download.delete()


def assert_denied(p, csrf, password):
    response = api(p, '/api/account/export', {'currentPassword': password}, {'X-Snake-Export-CSRF': csrf})
    assert response['code'] in (401, 403) and response['body'] is not None


def default_off(browser):
    with local_fixture('disabled') as (cfg, audit):
        p = profile(player(browser, cfg, 390), cfg)
        step(p, '#auth')
        expect(p.locator('#recovery-open-reset')).not_to_be_visible()
        assert api(p, '/recovery-bridge.mjs')['code'] == 404
        assert api(p, '/account-export-ui.mjs')['code'] == 404
        sign_in(p, PRIMARY, ORIGINAL, register=True)
        for selector in ('#recovery-open-issue','#session-revoke','#account-export'):
            expect(p.locator(selector)).not_to_be_visible()
        assert api(p, '/api/account/export-csrf')['code'] == 404
        assert api(p, '/api/account/session-csrf')['code'] == 404
        p.context.close()
    assert audit == {}


def run_enabled(browser):
    with local_fixture('enabled') as (cfg, audit):
        a,b,guest=[profile(player(browser,cfg,w),cfg) for w in (390,1280,390)]
        rival=profile(player(browser,cfg,1280),cfg)
        sign_in(a,PRIMARY,ORIGINAL,register=True)
        sign_in(b,PRIMARY,ORIGINAL)
        sign_in(rival,PEER,PEER_PASSWORD,register=True)
        assert api(a,'/api/account/me')['body']['balance']==100
        assert api(rival,'/api/account/me')['body']['balance']==100
        stale=api(b,'/api/account/export-csrf')
        assert stale['code']==200
        stale_csrf=stale['body']['csrfToken']
        # Actual purchase confirmation and skin selection in the profile.
        mint=step(a,'[data-item-id=mint]')
        mint.click()
        step(a,'#shop-accept').click()
        step(a,'#balance','40')
        if mint.is_enabled(): mint.click()
        step(a,'#equipped','Мята')
        step(a,'#recovery-open-issue').click()
        step(a,'#recovery-issue input[name=currentPassword]').fill(ORIGINAL)
        step(a,'#recovery-issue button[type=submit]').click()
        expect(a.locator('#recovery-list li')).to_have_count(10,timeout=9000)
        codes=a.locator('#recovery-list code').all_text_contents()
        assert len(set(codes))==10 and all(re.fullmatch(r'[A-F0-9]{8}(?:-[A-F0-9]{8}){3}', c) for c in codes)
        step(a,'#recovery-close').click()
        expect(a.locator('#recovery-list li')).to_have_count(0)
        claim(guest,codes[0],NEW,True)
        # Both signed browser contexts lost their independently issued sessions.
        assert api(a,'/api/account/me')['code']==401
        assert api(b,'/api/account/me')['code']==401
        assert api(rival,'/api/account/me')['body']['name']==PEER
        claim(guest,codes[0],'only-fixture-replay-852',False)
        sign_in(guest,PRIMARY,ORIGINAL,valid=False)
        sign_in(guest,PRIMARY,NEW)
        step(guest,'#balance','40')
        step(guest,'#equipped','Мята')
        assert_denied(guest,stale_csrf,NEW)
        # Wrong password is a real UI failure and must not emit a download.
        attempted=[]
        listener=lambda download: attempted.append(download)
        guest.on('download',listener)
        step(guest,'#account-export input[name=currentPassword]').fill(ORIGINAL)
        step(guest,'#account-export button[type=submit]').click()
        step(guest,'#account-export-status','Не получилось подтвердить пароль')
        assert not attempted
        guest.remove_listener('download',listener)
        forbid=[ORIGINAL,NEW,PEER_PASSWORD,stale_csrf,*codes]
        check_export(guest,NEW,PRIMARY,40,'mint',0,[PEER,*forbid])
        check_export(rival,PEER_PASSWORD,PEER,100,None,0,[PRIMARY,*forbid])
        # A second post-recovery login keeps a compatible profile tab open
        # while the original signed device is in the authoritative round.
        profile(b,cfg); sign_in(b,PRIMARY,NEW)
        realtime_proof=api(b,'/api/account/export-csrf')
        assert realtime_proof['code']==200
        before_revoke=realtime_proof['body']['csrfToken']
        for p,nick in ((guest,'fixture-snake-one'),(rival,'fixture-snake-two')):
            p.goto(cfg['origin'],wait_until='domcontentloaded')
            step(p,'#lobby')
            step(p,'input[name=nick]').fill(nick)
        step(guest,'#room-mode').select_option('timed')
        step(guest,'#submit').click()
        code=step(guest,'#room-code').inner_text()
        assert re.fullmatch(r'[A-HJ-NP-Z2-9]{6}',code)
        step(rival,'#friend-code').fill(code)
        step(rival,'#submit').click()
        for p in (guest,rival):
            step(p,'#room-code',code)
            step(p,'#status','В сети')
        step(guest,'#round-start').click()
        for p in (guest,rival):
            expect(p.locator('#round-clock')).to_have_text(re.compile(r'^\d+:\d\d$'),timeout=8500)
        step(b,'#session-revoke').click()
        step(b,'#session-revoke-cancel').click()
        expect(b.locator('#session-revoke-confirm')).not_to_be_visible()
        assert api(b,'/api/account/me')['code']==200
        assert api(guest,'/api/account/me')['code']==200
        step(b,'#session-revoke').click()
        step(b,'#session-revoke-accept').click()
        step(b,'#auth')
        assert api(guest,'/api/account/me')['code']==401
        assert api(b,'/api/account/me')['code']==401
        assert api(rival,'/api/account/me')['code']==200
        for p in (guest,rival):
            step(p,'#room-code',code)
            expect(p.locator('#round-results')).to_be_visible(timeout=21000)
        results=lambda p:[item.replace(' (ты)','') for item in p.locator('#round-results li').all_text_contents()]
        assert results(guest)==results(rival) and len(results(guest))==2
        profile(guest,cfg);sign_in(guest,PRIMARY,NEW)
        assert_denied(guest,before_revoke,NEW)
        profile(rival,cfg)
        step(guest,'#balance','50')
        step(guest,'#equipped','Мята')
        step(rival,'#balance','110')
        expect(guest.locator('#matches li')).to_have_count(1)
        expect(rival.locator('#matches li')).to_have_count(1)
        check_export(guest,NEW,PRIMARY,50,'mint',1,[PEER,*forbid])
        check_export(rival,PEER_PASSWORD,PEER,110,None,1,[PRIMARY,*forbid])
        for p in (a,b,guest,rival):p.context.close()
    assert audit == {'balances':[50,110],'epochs':[2,0],'used':1,'unused':9,'ledger':2,'finals':1},audit


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),headless=True,
                                   args=['--disable-dev-shm-usage'])
        default_off(browser)
        run_enabled(browser)
        print(json.dumps({'chromium':browser.version,'viewports':[390,1280],'defaultOff':True,
          'recovery':'10 codes; single-use; old password and two sessions revoked; mint preserved',
          'export':'four actual owner-only downloads; wrong password and stale proofs denied',
          'logoutAll':'inert cancel; both same-account devices revoked during round; peer unaffected',
          'settlement':'two identical rendered finals; one receipt; one +10 each; balance and history preserved'}))
        browser.close()
