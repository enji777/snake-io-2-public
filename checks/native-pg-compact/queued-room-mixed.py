"""A next-round entrant sees the same stock/V3 world and cannot change old PG rewards."""
import importlib.util
import json
import os
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

spec=importlib.util.spec_from_file_location('wire_runner',Path(__file__).with_name('run.py'))
wire=importlib.util.module_from_spec(spec);spec.loader.exec_module(wire)
ROOM_PASSWORD='Queue6'

def wallets(p,coins,history):
    p.wait_for_function("""([coins,history])=>fetch('/api/account/me',{cache:'no-store'}).then(r=>r.json()).then(
      x=>x.balance===coins&&x.recentMatches.length===history&&x.recentMatches.every(m=>m.coins===10))""",
      arg=[coins,history],timeout=8000,polling=200)

def begin(host,number):
    with host.expect_response(lambda r:r.url.endswith('/start-round')) as reply:
        wire.step(host,'#round-start').click()
    assert reply.value.status==200
    host.wait_for_function("""n=>wireFixture().streams.at(-1)?.frames.some(
      x=>x.frame.round.number===n&&x.frame.round.phase==='active')""",arg=number,timeout=5500)

def final(p,players):
    expect(p.locator('#round-results li')).to_have_count(players,timeout=15500)
    return [s.replace(' (ты)','') for s in p.locator('#round-results li').all_text_contents()]

def check(browser):
    with wire.account_fixture('enabled') as (cfg,audit):
        host=wire.browser_page(browser,cfg,1280,'MixedQueueHost',False)
        peer=wire.browser_page(browser,cfg,1280,'MixedQueuePeer',True)
        late=wire.browser_page(browser,cfg,390,'MixedQueueLate',True)
        for tab,nick in [(host,'First host'),(peer,'First peer'),(late,'Late V3')]:
            tab.locator('#room-nickname').fill(nick)
        host.locator('#room-access').select_option('password')
        host.locator('#room-password').fill(ROOM_PASSWORD)
        host.locator('#submit').click()
        wire.step(host,'#status','В сети')
        room=wire.step(host,'#room-code').inner_text()
        peer.locator('#friend-code').fill(room)
        peer.locator('#submit').click()
        expect(peer.locator('#room-password')).to_be_visible()
        peer.locator('#room-password').fill(ROOM_PASSWORD)
        peer.locator('#submit').click()
        wire.step(peer,'#status','В сети')
        expect(host.locator('#waiting-roster-list li')).to_have_count(2)
        peer.locator('#room-ready-toggle').click()
        expect(host.locator('#waiting-roster-list li').filter(has_text='First peer').locator('.waiting-roster-ready')).to_have_text('Готов')
        late.locator('#room-directory summary').tap()
        card=late.locator(f'[data-room-code="{room}"]')
        expect(card).to_contain_text('2/8')
        begin(host,1)
        late.locator('#refresh-room-directory').tap()
        expect(card).to_contain_text('На следующий раунд')
        card.tap();late.locator('#room-password').fill(ROOM_PASSWORD);late.locator('#submit').tap()
        wire.step(late,'#status','В сети')
        expect(late.locator('#queued-next-round')).to_be_visible()
        expect(late.locator('#boost')).to_be_disabled()
        seat=late.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1')).id")
        host.wait_for_function("""id=>wireFixture().streams[0].frames.some(x=>
          x.frame.round.phase==='active'&&x.frame.round.lobby?.queued?.includes(id))""",arg=seat)
        for tab in (host,peer):
            expect(tab.locator('#scores')).not_to_contain_text('Late V3',timeout=1500)
        expect(late.locator('#scores .score-own')).to_have_count(0)
        first=final(host,2)
        assert final(peer,2)==first and not any('Late V3' in s for s in first)
        expect(late.locator('#round-results')).to_be_hidden()
        for p in (host,peer):wallets(p,110,1)
        wallets(late,100,0)
        begin(host,2)
        expect(late.locator('#queued-next-round')).to_be_hidden()
        expect(host.locator('#scores')).to_contain_text('Late V3')
        common_final=final(host,3)
        assert final(peer,3)==common_final and final(late,3)==common_final
        wallets(host,120,2);wallets(peer,120,2);wallets(late,110,1)
        base=wire.sample(host)['streams'][0]
        target=wire.sample(late,True)['streams'][0]
        assert base['offer'] is None and target['offer']==wire.COMPACT
        assert target['taggedActive']>20
        def active(stream,number):
            return {r['frame']['tick']:r for r in stream['frames'] if r['frame']['round']['number']==number and r['frame']['round']['phase']=='active'}
        rows=[]
        for number in [1,2]:
            legacy,compact=active(base,number),active(target,number)
            common=set(legacy)&set(compact);assert len(common)>15
            assert all(legacy[k]['frame']==compact[k]['frame'] and compact[k]['packed'] for k in common)
            for k in common:
                f=compact[k]['frame'];p=next(x for x in f['players'] if x['id']==seat)
                if number==1:
                    assert seat in f['round']['lobby']['queued'] and not p['alive'] and not p['body'] and p['ack']==0
                else:
                    assert seat not in f['round'].get('lobby',{}).get('queued',[])
            rows.append(dict(round=number,ticks=len(common),legacySseBytes=sum(legacy[k]['bytes'] for k in common),
                             compactSseBytes=sum(compact[k]['bytes'] for k in common)))
        for p in (host,peer,late):p.context.close()
    assert audit=={'balances':[120,120,110],'ledger':5,'finals':2},audit
    return dict(viewports=[1280,1280,390],frames=rows,previousReward=0,lateNextReward=10,
                durableReceipts=audit['finals'],ledgerEntries=audit['ledger'],sameFinals=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        with pw.chromium.launch(executable_path=os.environ['CHROMIUM'],args=['--disable-dev-shm-usage']) as browser:
            print(json.dumps(check(browser)),flush=True)
