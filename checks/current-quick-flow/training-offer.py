"""Exact browser 20 s soak for the Quick waiting offer, and real pairing race."""
import importlib.util
import json
import os
from pathlib import Path
from time import monotonic
from playwright.sync_api import sync_playwright,expect

HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('quick_browser',HERE/'run.py')
quick=importlib.util.module_from_spec(spec);spec.loader.exec_module(quick)
TARGET='20 seconds in a real browser, not a replaced clock'

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),headless=True,
                               args=['--disable-dev-shm-usage','--no-proxy-server'])
    with quick.local_fixture('enabled') as (cfg,audit):
        mobile,racer,opponent=(quick.Client(browser,cfg,w) for w in (390,1280,1280))
        try:
            mobile.account(cfg,'QuickOfferQA')
            mobile_start=monotonic()
            solo=mobile.begin('night')
            racer_start=monotonic()
            waiting=racer.begin('ice')
            mobile.waiting(solo);racer.waiting(waiting)
            for person in (mobile,racer):
                expect(person.p.locator('#quick-elapsed')).to_have_attribute('role','timer')
                expect(person.p.locator('#quick-elapsed')).to_have_attribute('aria-live','off')
                expect(person.p.locator('#quick-offer')).to_be_empty()
            mobile.p.wait_for_function(
                "()=>+document.getElementById('quick-elapsed').textContent.split(':')[1]>=17",
                timeout=20500)
            expect(mobile.p.locator('#quick-training')).not_to_be_visible()
            assert len(mobile.admissions)==1 and len(racer.admissions)==1
            expect(mobile.p.locator('#quick-training')).to_be_visible(timeout=9000)
            assert monotonic()-mobile_start>=20
            expect(racer.p.locator('#quick-training')).to_be_visible(timeout=9000)
            assert monotonic()-racer_start>=20
            expect(mobile.p.locator('#quick-offer')).to_contain_text('или открыть тренировку')
            assert mobile.resume_locator()==solo and racer.resume_locator()==waiting
            assert len(mobile.admissions)==1 and len(racer.admissions)==1
            # Nominal transition: exactly one atomic cancel acknowledgement,
            # then a new unpaired training room with two labelled bots.
            leave='/room/'+solo['room']+'/leave-waiting'
            with mobile.p.expect_response(lambda r:r.url==cfg['origin']+leave) as accepted:
                with mobile.p.expect_response(lambda r:r.url==cfg['origin']+'/room' and r.request.method=='POST') as admitted:
                    mobile.press(mobile.p.locator('#quick-training'))
            assert accepted.value.status==200 and accepted.value.json()=={'ok':True,'trainingReady':True}
            got=admitted.value.json();assert admitted.value.status==201 and got['training'] and not got.get('quick')
            training={'room':got['room'],'id':got['id']}
            assert training['room']!=solo['room'] and mobile.admissions[-1]['mode']=='training'
            mobile.phase(training,'waiting');mobile.press(quick.step(mobile.p,'#round-start','Начать раунд'))
            mobile.phase(training,'active')
            f=mobile.p.evaluate("room=>QuickFlow.streams[room][0].frames.find(f=>f.round?.phase==='active')",training['room'])
            assert sum(p['bot'] for p in f['players'])==2 and {p['id'] for p in f['players'] if not p['bot']}=={training['id']}
            ack=mobile.events.index(('response','POST',leave,200))
            sent=max(i for i,event in enumerate(mobile.events) if event==('request','POST','/room',None))
            assert ack<sent
            # Hold only the outbound request from this owned browser; admit
            # the real opponent into the same server room before forwarding it.
            race='/room/'+waiting['room']+'/leave-waiting'
            held=[];racer.p.route(cfg['origin']+race,lambda route:held.append(route))
            racer.p.locator('#quick-training').focus()
            with racer.p.expect_request(lambda r:r.url==cfg['origin']+race):
                racer.p.keyboard.press('Enter')
            assert len(held)==1
            joined=opponent.begin('ice')
            assert joined['room']==waiting['room'] and joined['id']!=waiting['id']
            with racer.p.expect_response(lambda r:r.url==cfg['origin']+race) as refused:
                held[0].continue_()
            assert refused.value.status==409 and refused.value.json()['error']=='quick_already_matched'
            expect(racer.p.locator('#quick-training')).not_to_be_visible()
            verdict=quick.play((racer,opponent),[waiting,joined],'ice',False)
            assert racer.resume_locator()==waiting and len(racer.admissions)==1 and len(opponent.admissions)==1
            assert [x['mode'] for x in mobile.admissions]==['quick','training']
            for client in (mobile,racer,opponent):
                assert not client.errors and not client.off
            mobile.wallet(True);racer.wallet(False);opponent.wallet(False)
        finally:
            for c in (mobile,racer,opponent):c.ctx.close()
    assert audit=={'balances':[100],'ledger':0,'receipts':0,'outcomes':0,'lifecycle':0,
                   'starter_events':1,'other_account_events':0},audit
    print(json.dumps({'chromium':browser.version,'viewports':[390,1280],'timing':TARGET,
          '20sOfferNoAutoAdmission':True,'explicitAtomicTraining':True,'trainingBots':2,
          'serverRaceRefused':True,'sameQuickSeatsAndFinal':verdict,'noRewardMutation':audit}))
    browser.close()
