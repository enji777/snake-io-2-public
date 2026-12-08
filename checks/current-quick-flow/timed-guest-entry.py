"""Exact browser QA: late account creation and reconnect do not pay a guest seat."""
import importlib.util
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright,expect

HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('quick_browser',HERE/'run.py')
quick=importlib.util.module_from_spec(spec);spec.loader.exec_module(quick)

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),headless=True,
                               args=['--disable-dev-shm-usage','--no-proxy-server'])
    with quick.local_fixture('enabled') as (cfg,audit):
        host,guest=quick.Client(browser,cfg,1280),quick.Client(browser,cfg,390)
        try:
            host.account(cfg,'SignedBeforeTimedQA');guest.wallet(False)
            host.p.locator('#room-mode').select_option('timed')
            host.p.locator('select[name=arena]').select_option('ice')
            with host.p.expect_response(lambda r:r.url==cfg['origin']+'/room' and r.request.method=='POST') as admitted:
                a=host.admit(quick.step(host.p,'#submit'),False,'ice')
            assert 'guestEntry' not in admitted.value.json()
            guest.visit('?room='+a['room'])
            expect(guest.p.locator('#friend-code')).to_have_value(a['room'])
            with guest.p.expect_response(lambda r:r.url==cfg['origin']+'/room' and r.request.method=='POST') as admitted:
                b=guest.admit(quick.step(guest.p,'#submit'),False,'ice')
            assert admitted.value.json()['guestEntry'] is True
            assert a['room']==b['room'] and a['id']!=b['id']
            room=b['room']; phase=cfg['origin']+'/room/'+room+'/resume'
            with guest.p.expect_response(lambda r:r.url==phase and r.request.method=='POST') as resumed:
                guest.account(cfg,'LateGuestDuringWaitQA')
            assert resumed.value.status==200
            assert resumed.value.json()['guestEntry'] is True
            assert guest.resume_locator()==b and set(b)=={'room','id'}
            expect(guest.p.locator('#shell-player')).to_have_text('LateGuestDuringWaitQA')
            expect(guest.p.locator('#status')).to_have_text('В сети')
            assert len(guest.admissions)==1
            host.p.wait_for_function("""room=>{
              const f=QuickFlow.streams[room]?.at(-1)?.frames.at(-1),lobby=f?.round?.lobby;
              return f?.round?.phase==='waiting'&&lobby?.startSeats===2&&/^[a-f0-9]{24}$/.test(lobby.startRoster);
            }""",arg=room)
            expect(host.p.locator('#round-start-roster-note')).to_have_text('Подключены: 2 из 2.')
            with host.p.expect_response(lambda r:r.url==cfg['origin']+'/room/'+room+'/start-round') as started:
                host.press(quick.step(host.p,'#round-start','Начать раунд'))
            assert started.value.status==200,started.value.status
            for actor in (host,guest):
                actor.p.wait_for_function("""room=>QuickFlow.streams[room]?.some(s=>s.frames.some(f=>f.round?.phase==='active'))""",arg=room,timeout=5000)
            for c,seat in ((host,a),(guest,b)):
                expect(c.p.locator('#round-results li')).to_have_count(2,timeout=12000)
                c.p.wait_for_function("""room=>QuickFlow.streams[room]?.some(s=>s.frames.some(f=>f.round?.phase==='finished'))""",arg=room)
            expect(guest.p.locator('#result-reward-note')).to_contain_text('вошёл в этот матч гостем')
            expect(guest.p.locator('#result-reward-note')).to_contain_text('не начислятся')
            expect(guest.p.locator('#open-final-reward-profile')).not_to_be_visible()
            expect(guest.p.locator('#open-guest-next-profile')).not_to_be_visible()
            expect(guest.p.locator('#shell-account-button')).to_be_enabled()
            expect(host.p.locator('#result-reward-note')).to_contain_text('статус появится в профиле')
            expect(host.p.locator('#open-final-reward-profile')).to_be_visible()
            get_final="room=>QuickFlow.streams[room].flatMap(s=>s.frames).find(f=>f.round?.phase==='finished').round"
            fa,fb=host.p.evaluate(get_final,room),guest.p.evaluate(get_final,room)
            assert fa==fb and 'guestEntry' not in fa and len(fa['ranking'])==2
            expect(host.p.locator('#shell-balance')).to_have_text('110 монет',timeout=12000)
            expect(guest.p.locator('#shell-balance')).to_have_text('100 монет')
            guest.wallet(True)
            assert not host.errors and not guest.errors and not host.off and not guest.off
        finally:
            host.ctx.close();guest.ctx.close()
    assert audit=={'balances':[110,100],'ledger':1,'receipts':1,'outcomes':1,'lifecycle':1,
                   'starter_events':2,'other_account_events':0},audit
    print(json.dumps({'chromium':browser.version,'viewports':[1280,390],
          'lateAccountResumedSameGuestSeat':True,'absentInSharedFinal':True,'oneSignedPayout':True,
          'wallets':audit['balances'],'identicalFinal':True}))
    browser.close()
