"""A real Chromium offline/online transition on the same solo Quick seat."""
import importlib.util
import json
import os
from pathlib import Path
from time import monotonic
from playwright.sync_api import sync_playwright,expect

HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('quick_browser',HERE/'run.py')
quick=importlib.util.module_from_spec(spec);spec.loader.exec_module(quick)

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),headless=True,
                               args=['--disable-dev-shm-usage','--no-proxy-server'])
    with quick.local_fixture('enabled') as (cfg,audit):
        client=quick.Client(browser,cfg,390)
        try:
            original=client.begin('night')
            client.waiting(original)
            p=client.p
            p.wait_for_function("() => document.getElementById('quick-elapsed').textContent==='0:13'",timeout=15000)
            client.ctx.set_offline(True)
            expect(p.locator('#quick-wait')).not_to_be_visible()
            expect(p.locator('#quick-training')).not_to_be_visible()
            # This is a real browser offline setting and wait, not a replaced
            # clock, mocked response, or a claim about a kernel N1/N2 profile.
            p.wait_for_timeout(3600)
            client.ctx.set_offline(False)
            expect(p.locator('#quick-wait')).to_be_visible(timeout=6000)
            label=p.locator('#quick-elapsed').inner_text()
            resumed=int(label.split(':')[1])
            assert 13<=resumed<=15,label
            assert client.resume_locator()==original
            expect(p.locator('#quick-training')).not_to_be_visible()
            at=monotonic()
            expect(p.locator('#quick-training')).to_be_visible(timeout=10000)
            elapsed=monotonic()-at
            assert 3<=elapsed<=9,elapsed
            assert len(client.admissions)==1 and client.resume_locator()==original
            assert not client.errors and not client.off
            client.leave(original)
        finally:
            client.ctx.close()
    assert audit=={'balances':None,'ledger':0,'receipts':0,'outcomes':0,'lifecycle':0,
                   'starter_events':0,'other_account_events':0},audit
    print(json.dumps({'chromium':browser.version,'view':390,'sameSeat':True,'resumedSeconds':resumed,
                      'actualBrowserOfflineSeconds':3.6,'remainingUntilOfferSeconds':round(elapsed,2),
                      'noNewAdmission':True}))
    browser.close()
