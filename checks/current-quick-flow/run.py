"""QA-02: current signed HTTPS/PG Quick cancellation, pairing and rematch."""
import hashlib
import json
import os
from pathlib import Path
import sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright,expect

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent/'native-pg-accounts'))
import run as common  # noqa: E402
common.FIXTURE=HERE/'fixture.mjs'
from run import local_fixture,api,profile,sign_in,step  # noqa: E402

PROBE=(HERE/'observe.js').read_text()
PASSWORD='disposable-owned-quick-flow-only-60'
PATHS=('online/public/client.js','online/public/recovery.js','online/server.mjs','staging/persistent-lab.mjs','unified/shell.js')
HASHES={p:hashlib.sha256((HERE.parents[1]/p).read_bytes()).hexdigest() for p in PATHS}
LOCATOR="() => JSON.parse(sessionStorage.getItem('snake.resume.v1'))"
PHASE="""([room,phase]) => QuickFlow.streams[room]?.[0]?.frames.some(f=>f.round?.phase===phase)"""


class Client:
    def __init__(self,browser,cfg,width):
        self.origin=cfg['origin'];self.touch=width<400
        self.ctx=browser.new_context(viewport={'width':width,'height':844},has_touch=self.touch,
            is_mobile=self.touch,ignore_https_errors=True,service_workers='block')
        self.p=self.ctx.new_page();self.events=[];self.errors=[];self.admissions=[];self.off=[]
        self.p.add_init_script(PROBE)
        self.p.on('pageerror',lambda error:self.errors.append(type(error).__name__))
        def route(r):
            if r.request.url.startswith(self.origin+'/'):r.continue_()
            else:self.off.append(urlparse(r.request.url).scheme);r.abort()
        self.ctx.route('**/*',route)
        def request(r):
            path=urlparse(r.url).path
            self.events.append(('request',r.method,path,None))
            if r.method=='POST' and path=='/room':self.admissions.append(r.post_data_json)
        self.p.on('request',request)
        self.p.on('response',lambda r:self.events.append(('response',r.request.method,urlparse(r.url).path,r.status)))
        self.visit()
        step(self.p,'#code').fill(cfg['accessCode'])
        self.press(self.p.get_by_role('button',name='Войти в игру'))
        step(self.p,'#lobby')
        exact=self.p.request.get(self.origin+'/client.js')
        assert exact.status==200 and hashlib.sha256(exact.body()).hexdigest()==HASHES['online/public/client.js']
    def press(self,control):
        (control.tap if self.touch else control.click)()
    def visit(self,query=''):
        self.p.goto(self.origin+'/'+query,wait_until='domcontentloaded')
    def account(self,cfg,nick):
        profile(self.p,cfg)
        sign_in(self.p,nick,PASSWORD,register=True)
        self.visit()
        step(self.p,'#shell-player',nick)
        self.wallet(True)
    def wallet(self,signed):
        status=api(self.p,'/api/account/me')
        if not signed:
            assert status['code']==401
        else:
            assert status['code']==200 and status['body']['balance']==100 and not status['body']['recentMatches']
            matches=api(self.p,'/api/account/matches')
            assert matches['code']==200 and matches['body']['matches']==[]
    def admit(self,trigger,quick,arena):
        with self.p.expect_response(lambda r:r.url==self.origin+'/room' and r.request.method=='POST') as admitted:
            self.press(trigger)
        r=admitted.value
        assert r.status==201
        got=r.json()
        assert bool(got.get('quick')) is quick and got['arena']==arena and not got['training']
        seat={'room':got['room'],'id':got['id']}
        self.p.wait_for_function("""seat=>JSON.stringify(JSON.parse(sessionStorage.getItem('snake.resume.v1')))===JSON.stringify(seat)""",arg=seat)
        step(self.p,'#status','В сети')
        return seat
    def begin(self,arena):
        step(self.p,'#lobby')
        current=self.p.locator('select[name=arena]')
        if current.input_value()!=arena:current.select_option(arena)
        seat=self.admit(step(self.p,'#quick'),True,arena)
        assert self.admissions[-1]['mode']=='quick' and self.admissions[-1]['code']==''
        return seat
    def resume_locator(self):return self.p.evaluate(LOCATOR)
    def phase(self,seat,phase):self.p.wait_for_function(PHASE,arg=[seat['room'],phase])
    def waiting(self,seat):
        self.phase(seat,'waiting')
        expect(self.p.locator('#leave')).to_have_text('Отменить поиск')
        expect(self.p.locator('#quick-wait')).to_be_visible()
        expect(self.p.locator('#quick-training')).not_to_be_visible()
        wait=self.p.evaluate("""room=>QuickFlow.streams[room][0].frames.findLast(f=>f.round?.phase==='waiting')""",seat['room'])
        assert [p['id'] for p in wait['players']]==[seat['id']] and not wait['players'][0]['bot']
    def confirmed_leave(self,target):
        self.p.wait_for_function("""path=>QuickFlow.leaves.some(r=>r.path===path&&r.status===200&&r.body.ok===true&&Object.keys(r.body).length===1)""",arg=target)
    def leave(self,seat):
        target='/room/'+seat['room']+'/leave'
        with self.p.expect_response(lambda r:r.url==self.origin+target and r.request.method=='POST') as done:
            self.press(step(self.p,'#leave'))
        assert done.value.status==200
        self.confirmed_leave(target)
        step(self.p,'#lobby')
        assert self.resume_locator() is None
        self.p.wait_for_function('room => QuickFlow.streams[room][0].closed',arg=seat['room'])
    def rematch(self,seat):
        target='/room/'+seat['room']+'/leave'
        trigger=step(self.p,'#round-start','Найти новый матч')
        with self.p.expect_response(lambda r:r.url==self.origin+target and r.request.method=='POST') as done:
            fresh=self.admit(trigger,True,'night')
        assert done.value.status==200
        self.confirmed_leave(target)
        ack=self.events.index(('response','POST',target,200))
        new=max(i for i,event in enumerate(self.events) if event==('request','POST','/room',None))
        assert ack<new and fresh['room']!=seat['room']
        return fresh
    def fresh_pair(self,seat,arena,expected_ids):
        self.phase(seat,'active')
        f=self.p.evaluate("room=>QuickFlow.streams[room][0].frames.find(f=>f.round?.phase==='active')",seat['room'])
        assert f['arena']==arena and len(f['players'])==2 and all(not row['bot'] for row in f['players'])
        assert {row['id'] for row in f['players']}==expected_ids
        return f['tick']
    def final(self,seat):
        expect(self.p.locator('#round-results li')).to_have_count(2)
        expect(self.p.locator('#result-reward-note')).to_contain_text('наград нет')
        expect(self.p.locator('#open-final-reward-profile')).not_to_be_visible()
        expect(self.p.locator('#open-guest-next-profile')).not_to_be_visible()
        self.phase(seat,'finished')
        final=self.p.evaluate("room=>QuickFlow.streams[room][0].frames.find(f=>f.round?.phase==='finished')",seat['room'])
        ui=[' '.join(row.replace(' (ты)','').split()) for row in self.p.locator('#round-results li').all_text_contents()]
        return final,ui


def play(actors,seats,arena,controls):
    room=seats[0]['room']; ids={seat['id'] for seat in seats}
    assert room==seats[1]['room'] and len(ids)==2
    ticks=[c.fresh_pair(seat,arena,ids) for c,seat in zip(actors,seats)]
    if controls:
        c=actors[1]
        expect(c.p.locator('#boost')).to_be_enabled()
        step(c.p,'#board').focus()
        c.p.keyboard.down('Space')
        c.p.wait_for_function("""([room,id])=>QuickFlow.inputs.some(i=>i.path==='/room/'+room+'/input'&&i.status===200&&i.boost&&
          QuickFlow.streams[room][0].frames.some(f=>f.round?.phase==='active'&&f.players.some(s=>s.id===id&&s.ack>=i.seq&&s.boost)))""",
          arg=[room,seats[1]['id']],timeout=3000)
        c.p.keyboard.up('Space')
    finals=[c.final(seat) for c,seat in zip(actors,seats)]
    assert finals[0][0]['round']==finals[1][0]['round'] and finals[0][1]==finals[1][1]
    assert all(f[0]['tick']>ticks[i] and f[0]['arena']==arena for i,f in enumerate(finals))
    assert {row['id'] for row in finals[0][0]['round']['ranking']}==ids
    return {'arena':arena,'twoHumans':True,'sameVisibleAndWireFinal':True,'noRewardNote':True,'acceptedKeyboardBoost':controls}


def run(browser):
    with local_fixture('enabled') as (cfg,audit):
        a,b=Client(browser,cfg,390),Client(browser,cfg,1280)
        try:
            a.account(cfg,'QuickSignedQA')
            b.wallet(False)
            # The guest opens a genuine existing parent room, used as the
            # invitation in the other player's URL, not a fictional string.
            b.p.locator('#room-mode').select_option('sandbox')
            parent=b.admit(step(b.p,'#submit'),False,'night')
            a.visit('?room='+parent['room'])
            expect(a.p.locator('#friend-code')).to_have_value(parent['room'])
            assert a.resume_locator() is None
            # A ready invitation deliberately hides other modes; clearing
            # removes both the form value and URL query, without entering it.
            expect(a.p.locator('#quick')).not_to_be_visible()
            a.press(step(a.p,'#clear-friend-code'))
            expect(a.p.locator('#friend-code')).to_have_value('')
            assert not urlparse(a.p.url).query
            first=[a.begin('night')]
            a.waiting(first[0])
            assert first[0]['room']!=parent['room']
            b.press(step(b.p,'#leave'))
            step(b.p,'#lobby')
            assert b.resume_locator() is None
            first.append(b.begin('night'))
            results=[play((a,b),first,'night',True)]
            a.wallet(True);b.wallet(False)
            second=[a.rematch(first[0])]
            a.waiting(second[0])
            second.append(b.rematch(first[1]))
            assert not ({x['id'] for x in first}&{x['id'] for x in second})
            results.append(play((a,b),second,'night',True))
            a.wallet(True);b.wallet(False)
            a.leave(second[0]);b.leave(second[1])
            # An account created after two previous guest results has
            # pristine history; later signed Quick is still unrewarded.
            b.account(cfg,'QuickFormerGuestQA')
            expect(a.p.locator('#friend-code')).to_have_value('')
            assert not urlparse(a.p.url).query
            canceled=a.begin('ice')
            a.waiting(canceled)
            a.leave(canceled)
            rejected=b.begin('ice')
            b.waiting(rejected)
            assert rejected['room']!=canceled['room'] and rejected['id']!=canceled['id']
            active=a.begin('ice')
            assert active['room']==rejected['room'] and active['id']!=canceled['id']
            results.append(play((a,b),[active,rejected],'ice',False))
            a.wallet(True);b.wallet(True)
            rooms={first[0]['room'],second[0]['room'],canceled['room'],active['room']}
            assert len(rooms)==4 and parent['room'] not in rooms
            for actor,wanted,leaves in ((a,4,3),(b,3,2)):
                quick=[x for x in actor.admissions if x['mode']=='quick']
                assert len(quick)==wanted and all(x['code']=='' for x in quick)
                assert sum(1 for edge in actor.events if edge[:2]==('request','POST') and edge[2].endswith('/leave'))==leaves
                assert not any(edge[0]=='request' and edge[2].endswith(('/resume','/leave-waiting','/start-round')) for edge in actor.events)
                assert not actor.errors and not actor.off
            assert len(a.admissions)==4 and len(b.admissions)==4  # B includes the deliberate parent sandbox.
            assert not any(edge[0]=='request' and edge[2].startswith('/room/'+parent['room']+'/') for edge in a.events)
        finally:a.ctx.close();b.ctx.close()
    assert audit=={'balances':[100,100],'ledger':0,'receipts':0,'outcomes':0,'lifecycle':0,'starter_events':2,'other_account_events':0},audit
    return {'rounds':results,'confirmedSameSessionRematch':True,'confirmedIceCancelBeforeNewPair':True,
            'realParentInvitationNeverResumedOrJoined':True,'guestLaterLoginPristine':True,
            'noEconomyMutation':audit,'unexpectedBrowserErrors':0,'viewports':[390,1280]}


if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),headless=True,args=['--disable-dev-shm-usage','--no-proxy-server'])
        print(json.dumps({'chromium':browser.version,'sourceSha256':HASHES,**run(browser)}))
        browser.close()
