"""QA-16 actual browser timed/rematch/account/shop flow."""
import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright,expect

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent/'native-pg-accounts'))
import run as common  # noqa: E402
common.FIXTURE=HERE/'fixture.mjs'
from run import local_fixture,api,step  # noqa: E402

PROBE=(HERE/'observe.js').read_text()
PASSWORD='disposable-owned-flow-fixture-73'
SOURCES=('online/public/client.js','unified/shell.js','accounts/panel.html','accounts/panel.js','staging/persistent-lab.mjs')
HASHES={p:sha256((HERE.parent.parent/p).read_bytes()).hexdigest() for p in SOURCES}


def press(control, touch):
    (control.tap if touch else control.click)()


def dimensions(root, label):
    state=root.locator('html').evaluate('''el => ({
      width:el.clientWidth,scrollWidth:el.scrollWidth,innerWidth:el.ownerDocument.defaultView.innerWidth,
      scrollbar:el.ownerDocument.defaultView.innerWidth-el.clientWidth
    })''')
    assert state['width']>=240 and state['scrollWidth']<=state['width']+1,(label,state)
    return state['width']


class Client:
    def __init__(self,browser,cfg,width):
        self.origin=cfg['origin'];self.touch=width<400;self.width=width
        self.ctx=browser.new_context(viewport={'width':width,'height':568 if width==320 else 844},has_touch=self.touch,
             is_mobile=self.touch,ignore_https_errors=True,service_workers='block')
        self.http=[];self.errors=[];self.console=[];self.blocked=[];self.main=[]
        def local(route):
            if route.request.url.startswith(self.origin+'/'):
                route.continue_()
            else:
                self.blocked.append(urlparse(route.request.url).scheme)
                route.abort()
        self.ctx.route('**/*',local)
        self.ctx.add_init_script(PROBE)
        self.p=self.ctx.new_page()
        self.p.set_default_timeout(8500)
        self.p.on('request',lambda r:self.http.append((r.method,urlparse(r.url).path)))
        self.p.on('pageerror',lambda e:self.errors.append(str(e)))
        self.p.on('console',lambda msg:self.console.append((msg.text,msg.location)) if msg.type=='error' else None)
        self.p.on('framenavigated',lambda frame:self.main.append(urlparse(frame.url).path) if frame==self.p.main_frame else None)
        self.p.goto(self.origin+'/',wait_until='domcontentloaded')
        step(self.p,'#code').fill(cfg['accessCode'])
        self.mutation('/access',self.p.get_by_role('button',name='Войти в игру'),303,json_body=False)
        step(self.p,'#lobby')
        expect(self.p.locator('#shell-player')).to_have_text('Гость')
        self.layout={'menu':dimensions(self.p,'menu')}
        assert self.layout['menu']==width,f'{width}px menu'
        self.base_nav=len(self.main)
    def mutation(self,suffix,control,code=200,json_body=True):
        with self.p.expect_response(lambda r:r.url==self.origin+suffix and r.request.method=='POST') as sent:
            press(control,self.touch)
        assert sent.value.status==code,(self.width,suffix,sent.value.status)
        if json_body:return sent.value.json()
    def open_profile(self,from_result=False):
        if from_result:
            trigger=step(self.p,'#open-final-reward-profile')
        else:
            trigger=step(self.p,'#shell-account-button')
        press(trigger,self.touch)
        step(self.p,'#shell-profile')
        prof=self.p.frame_locator('#shell-profile-frame')
        if from_result:
            expect(prof.locator('#history')).to_be_visible(timeout=9000)
            expect(prof.locator('#history-title')).to_be_focused()
        return prof
    def close_profile(self,return_result=False):
        press(step(self.p,'[data-shell-close="shell-profile"]'),self.touch)
        expect(self.p.locator('#shell-profile')).to_be_hidden()
        if return_result:
            expect(self.p.locator('#open-final-reward-profile')).to_be_focused()
    def register(self,name):
        prof=self.open_profile()
        expect(prof.locator('#auth')).to_be_visible()
        prof.locator('#auth input[name=username]').fill(name)
        prof.locator('#auth input[name=password]').fill(PASSWORD)
        self.mutation('/api/account/register',prof.locator('#auth [value=register]'),201)
        expect(prof.locator('#balance')).to_have_text('Игровые монеты: 100')
        self.layout['profile']=dimensions(prof,'embedded profile')
        self.close_profile()
        expect(self.p.locator('#shell-player')).to_have_text(name)
        expect(self.p.locator('#shell-balance')).to_have_text('100 монет')
    def enter(self,mode,name,code=None):
        step(self.p,'input[name=nick]').fill(name)
        if code:step(self.p,'#friend-code').fill(code)
        else:step(self.p,'#room-mode').select_option(mode)
        seat=self.mutation('/room',step(self.p,'#submit'),201)
        assert seat['mode']==mode and seat['training'] is False and seat.get('quick') is not True
        step(self.p,'#status','В сети')
        expect(self.p.locator('#board')).to_be_focused()
        self.layout['arena']=dimensions(self.p,'narrow arena')
        assert self.layout['arena']==self.width
        return seat
    def purchase(self):
        prof=self.open_profile(from_result=True)
        expect(prof.locator('#matches li')).to_have_count(2)
        expect(prof.locator('#balance')).to_have_text('Игровые монеты: 120')
        expect(prof.locator('#matches li').first).to_contain_text('10')
        status=api(self.p,'/api/account/matches')
        assert status['code']==200 and len(status['body']['matches'])==2
        assert all(m['payout']=={'state':'applied','coins':10} for m in status['body']['matches'])
        mint=prof.locator('[data-item-id=mint]')
        bought=self.http.count(('POST','/api/account/buy'))
        press(mint,self.touch)
        dialog=prof.get_by_role('dialog',name='Подтвердить покупку?')
        expect(dialog).to_be_visible()
        expect(prof.locator('#shop-cancel')).to_be_focused()
        # Check modal bounds against its actual embedded viewport, not screen size.
        assert dialog.evaluate('''el => {
          const r=el.getBoundingClientRect(),width=el.ownerDocument.documentElement.clientWidth;
          return r.left>=-1&&r.right<=width+1&&r.width>0;
        }'''),self.width
        press(prof.locator('#shop-cancel'),self.touch)
        expect(dialog).to_be_hidden()
        expect(mint).to_be_focused()
        assert self.http.count(('POST','/api/account/buy'))==bought
        assert api(self.p,'/api/account/me')['body']['balance']==120
        press(mint,self.touch)
        expect(dialog).to_be_visible()
        sale=self.mutation('/api/account/buy',dialog.get_by_role('button',name='Купить за 60',exact=True))
        assert sale['applied'] and sale['balance']==60 and 'mint' in sale['inventory']
        expect(prof.locator('#balance')).to_have_text('Игровые монеты: 60')
        order=self.mutation('/api/account/equip',mint)
        assert order['equipped']=='mint'
        expect(prof.locator('#equipped')).to_contain_text('Мята')
        self.close_profile(return_result=True)
        expect(self.p.locator('#shell-skin')).to_have_text('Облик: Мята')
        expect(self.p.locator('#shell-balance')).to_have_text('60 монет')
        expect(self.p.locator('#round-results li')).to_have_count(2)
    def final(self,room,number):
        expect(self.p.locator('#round-results li')).to_have_count(2,timeout=14000)
        self.p.wait_for_function("""({room,number}) => FlowQA.rooms[room]?.[0]?.frames.some(f=>f.round?.number===number&&f.round.phase==='finished')""",
                                 arg={'room':room,'number':number})
        rows=self.p.locator('#round-results li').all_text_contents()
        final=self.p.evaluate("""({room,number}) => FlowQA.rooms[room][0].frames.find(f=>f.round?.number===number&&f.round.phase==='finished').round""",
                              {'room':room,'number':number})
        return final,[' '.join(r.replace(' (ты)','').split()) for r in rows]
    def leave(self):
        press(step(self.p,'#leave'),self.touch)
        step(self.p,'#lobby')
    def validate(self,host):
        assert self.http.count(('POST','/room'))==2
        assert self.http.count(('POST','/api/account/register'))==1
        assert self.http.count(('POST','/api/account/buy'))==self.http.count(('POST','/api/account/equip'))==1
        assert sum(method=='POST' and url.endswith('/start-round') for method,url in self.http)==(2 if host else 0)
        assert sum(method=='GET' and url.endswith('/stream') for method,url in self.http)==2
        assert len(self.main)==self.base_nav
        assert not self.errors and not self.blocked,(self.width,self.errors,self.blocked)
        expected_auth=[e for e in self.console if e[0].startswith('Failed to load resource:')
            and ('401' in e[0]) and urlparse(e[1].get('url','')).path=='/api/account/me']
        unexpected=[e for e in self.console if e not in expected_auth]
        assert not unexpected,(self.width,unexpected)
        return len(expected_auth)


def case(browser,mobile):
    with local_fixture('enabled') as (cfg,audit):
        a,b=Client(browser,cfg,mobile),Client(browser,cfg,1280)
        try:
            a.register('FlowHost'+str(mobile))
            b.register('FlowPeer'+str(mobile))
            a_seat=a.enter('timed','Host Player QA')
            b_seat=b.enter('timed','Peer Player QA',a_seat['room'])
            room=a_seat['room']
            assert a_seat['id']!=b_seat['id'] and b_seat['room']==room
            for number in (1,2):
                phase='waiting' if number==1 else 'finished'
                a.p.wait_for_function("""([room,phase])=>{
                  const f=FlowQA.rooms[room]?.at(-1)?.frames.at(-1), lobby=f?.round?.lobby;
                  return f?.round?.phase===phase&&lobby?.startSeats===2&&/^[a-f0-9]{24}$/.test(lobby.startRoster);
                }""",arg=[room,phase])
                expect(a.p.locator('#round-start-roster-note')).to_have_text('Подключены: 2 из 2.')
                start=step(a.p,'#round-start','Начать раунд' if number==1 else 'Ещё раунд')
                val=a.mutation('/room/'+room+'/start-round',start)
                assert val['round']['number']==number
                for c in (a,b):
                    expect(c.p.locator('#round-clock')).to_have_text(re.compile(r'^\d+:\d\d$'))
                    expect(c.p.locator('#shell-account-button')).to_be_disabled()
                    expect(c.p.locator('#open-final-reward-profile')).not_to_be_visible()
                finals=[c.final(room,number) for c in (a,b)]
                assert finals[0]==finals[1] and len(finals[0][1])==2
                for c in (a,b):
                    expect(c.p.locator('#shell-account-button')).to_be_enabled()
                    expect(c.p.locator('#shell-balance')).to_have_text(f'{100+10*number} монет')
            for c in (a,b):c.purchase()
            for c in (a,b):c.leave()
            sandbox=a.enter('sandbox','Host Sandbox QA')
            paired=b.enter('sandbox','Peer Sandbox QA',sandbox['room'])
            assert sandbox['room']!=room and sandbox['id']!=a_seat['id'] and paired['id']!=b_seat['id']
            for c in (a,b):
                expect(c.p.locator('#round-results')).to_be_hidden()
                c.p.wait_for_function("""room=>FlowQA.rooms[room]?.[0]?.frames.some(f=>f.count===2&&f.own?.alive&&
                   f.own.skin==='mint'&&f.own.color==='#55f3a5')&&FlowQA.mintStrokes>=3""",arg=sandbox['room'])
                profile=api(c.p,'/api/account/me')['body']
                assert profile['balance']==60 and profile['equipped']=='mint' and len(profile['recentMatches'])==2
            expected401=[a.validate(True),b.validate(False)]
            layout=[a.layout,b.layout]
        finally:
            a.ctx.close();b.ctx.close()
    assert audit=={'balances':[60,60],'ledger':4,'finals':2,'pending':0,'outcomes':4,
                   'paid_per_match':[2,2],'paid_per_player':[2,2],'mint_buys':2,'equipped':2,'minted':2},audit
    return {'widths':[mobile,1280],'timedFinals':2,'paidEach':20,'mintCostEach':60,'walletEach':60,
            'singleSameRoomRematch':True,'exactSameRenderedFinals':True,
            'skinAppliedFreshSandboxAndCanvas':True,'focusAndBounds':layout,'expectedGuest401':expected401,
            'browserErrors':0,'duplicateMutations':0,'pgAudit':audit}


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--width',type=int,choices=[320,390])
    parser.add_argument('--engine',choices=['chromium','webkit'],default='chromium')
    args=parser.parse_args()
    with sync_playwright() as pw:
        options=dict(executable_path=os.environ.get('CHROMIUM'),args=['--disable-dev-shm-usage']) if args.engine=='chromium' else {}
        browser=getattr(pw,args.engine).launch(headless=True,**options)
        for width in ([args.width] if args.width else [320,390]):
            print(json.dumps({'engine':args.engine,'version':browser.version,'sourceSha256':HASHES,**case(browser,width)}),flush=True)
        browser.close()
