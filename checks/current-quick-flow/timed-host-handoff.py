"""Existing room host leaves explicitly; remaining signed seats keep the match."""
import importlib.util
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
spec=importlib.util.spec_from_file_location('quick_browser',Path(__file__).with_name('run.py'))
quick=importlib.util.module_from_spec(spec);spec.loader.exec_module(quick)

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),headless=True,
                               args=['--no-proxy-server','--disable-dev-shm-usage'])
    with quick.local_fixture('enabled') as (cfg,audit):
        host,first,second=[quick.Client(browser,cfg,w) for w in (1280,390,1280)]
        try:
            first.account(cfg,'HandoffFirstQA');second.account(cfg,'HandoffSecondQA')
            host.p.locator('#room-mode').select_option('timed')
            host.p.locator('select[name=arena]').select_option('ice')
            old=host.admit(quick.step(host.p,'#submit'),False,'ice')
            code=old['room'];seats=[]
            for actor in (first,second):
                actor.visit('?room='+code)
                expect(actor.p.locator('#friend-code')).to_have_value(code)
                seats.append(actor.admit(quick.step(actor.p,'#submit'),False,'ice'))
                expect(actor.p.locator('#round-start')).to_be_hidden()
            ids=[p['id'] for p in seats]
            assert len(set(ids+[old['id']]))==3
            assert host.resume_locator()==old
            host.leave(old)
            expect(first.p.locator('#round-start')).to_be_visible(timeout=3500)
            expect(second.p.locator('#round-start')).to_be_hidden()
            first.p.wait_for_function("""([room,owner])=>QuickFlow.streams[room]?.[0]?.frames.some(f=>
                f.round?.host===owner && f.round?.phase==='waiting' && f.players.length===2)""",
                arg=[code,ids[0]],timeout=3200)
            start=cfg['origin']+'/room/'+code+'/start-round'
            with first.p.expect_response(lambda r:r.url==start and r.request.method=='POST') as started:
                first.press(quick.step(first.p,'#round-start','Начать раунд'))
            assert started.value.status==200
            finals=[]
            for actor,seat in zip((first,second),seats):
                expect(actor.p.locator('#round-results li')).to_have_count(2,timeout=14000)
                actor.phase(seat,'finished')
                finals.append(actor.p.evaluate("""(room)=>QuickFlow.streams[room][0].frames
                  .find(f=>f.round?.phase==='finished').round""",code))
                assert actor.resume_locator()==seat and len(actor.admissions)==1
                expect(actor.p.locator('#shell-balance')).to_have_text('110 монет',timeout=12000)
            assert finals[0]==finals[1] and sorted(r['id'] for r in finals[0]['ranking'])==sorted(ids)
            # The next explicit exit is after the accepted final. The
            # second original join becomes the same room's new host.
            first.leave(seats[0])
            expect(second.p.locator('#round-start')).to_have_text('Ещё раунд',timeout=3500)
            with second.p.expect_response(lambda r:r.url==start and r.request.method=='POST') as next_round:
                second.press(second.p.locator('#round-start'))
            assert next_round.value.status==200 and next_round.value.json()['round']['number']==2
            expect(second.p.locator('#round-results li')).to_have_count(1,timeout=14000)
            expect(second.p.locator('#shell-balance')).to_have_text('120 монет',timeout=12000)
            assert second.resume_locator()==seats[1] and len(second.admissions)==1
            assert not any(c.errors or c.off for c in (host,first,second))
        finally:
            for c in (host,first,second):c.ctx.close()
    assert audit=={'balances':[110,120],'ledger':3,'receipts':2,'outcomes':3,
                   'lifecycle':2,'starter_events':2,'other_account_events':0},audit
    print(json.dumps({'chromium':browser.version,'viewports':[1280,390,1280],
      'oldGuestExited':True,'sameRoomAndSeats':True,'sameFinal':True,'immediateNextHost':True,'sameRoomRematchAfterFinishedDeparture':True,**audit}))
    browser.close()
