"""N3: live Chromium + PG + signed HTTPS, real local TCP cuts and port refusal."""
import argparse
import hashlib
import json
import os
import re
import socket
import sys
import time
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright,expect
from tcp_cut import Tunnel

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent/'native-pg-accounts'))
import run as common  # noqa: E402
common.FIXTURE=HERE/'fixture.mjs'
from run import local_fixture,api,step,profile,sign_in  # noqa: E402

CASE={
 'dual5':{'cut':('a','b'),'seconds':5},
 'single15':{'cut':('b',),'seconds':15},
 'expiry70':{'cut':('a',),'seconds':70},
}
SOURCE=('staging/persistent-lab.mjs','online/server.mjs','online/public/client.js','online/public/recovery.js')
HASHES={p:hashlib.sha256((HERE.parent.parent/p).read_bytes()).hexdigest() for p in SOURCE}
ROOM=re.compile(r'^/room/[A-HJ-NP-Z2-9]{6}/(stream|resume)$')
INSTRUMENT="""(() => {
 function init(){
  const el=id=>document.getElementById(id);
  if(!el('status'))return;
  window.n3Ui={off:false,disabled:false,overlay:false,inPlay:false,onlineAfter:false};
  const record=()=>{
   const state=window.n3Ui, status=el('status').textContent.trim();
   if(status==='Нет связи'){
    state.off=true;state.disabled ||= el('boost').disabled;
    state.overlay ||= el('overlay-text').textContent.includes('Переподключаюсь');
    state.inPlay ||= !el('game').hidden;
   }
   if(state.off&&status==='В сети')state.onlineAfter=true;
  };
  new MutationObserver(record).observe(el('status'),{childList:true,subtree:true,characterData:true});
 }
 addEventListener('DOMContentLoaded',init,{once:true});
})();"""
PASSWORD='synthetic-native-n3-browser-password-65'


def health(page):
    return page.evaluate("""async () => {
      try {
        const r=await fetch('/health',{cache:'no-store',signal:AbortSignal.timeout(1600)});
        return [r.status,(await r.json()).ok];
      } catch(e){return [null,e.name];}
    }""")


def locator(p):
    return p.evaluate("() => JSON.parse(sessionStorage.getItem('snake.resume.v1'))")


def result(p):
    expect(p.locator('#round-results')).to_be_visible(timeout=16000)
    return [' '.join(row.replace(' (ты)','').split()) for row in p.locator('#round-results li').all_text_contents()]


def wallet(p):
    for _ in range(25):
        r=api(p,'/api/account/me')
        if r['code']==200 and r['body']['balance']==110:break
        p.wait_for_timeout(120)
    assert r['code']==200 and r['body']['balance']==110
    history=r['body']['recentMatches']
    assert len(history)==1 and history[0]['coins']==10


def setup(browser,cfg,tunnel,label,width,counters,errors):
    context=browser.new_context(viewport={'width':width,'height':844},has_touch=width<400,is_mobile=width<400,
     ignore_https_errors=True,proxy={'server':tunnel.proxy,'bypass':'<-loopback>'},service_workers='block')
    context.route('**/*',lambda route:route.continue_() if route.request.url.startswith(cfg['origin']+'/') else route.abort())
    p=context.new_page()
    p.add_init_script(INSTRUMENT)
    counts={'join':0,'resume':0,'stream':0,'streamFailures':0};counters[label]=counts
    def requested(req):
        path=urlparse(req.url).path
        if req.method=='POST' and path=='/room':counts['join']+=1
        match=ROOM.fullmatch(path)
        if match and req.method==('GET' if match[1]=='stream' else 'POST'):
            counts[match[1]]+=1
    def refused(req):
        match=ROOM.fullmatch(urlparse(req.url).path)
        if match and match[1]=='stream':counts['streamFailures']+=1
    p.on('request',requested);p.on('requestfailed',refused)
    p.on('pageerror',lambda error:errors.append(type(error).__name__))
    p.goto(cfg['origin'],wait_until='domcontentloaded')
    step(p,'#code').fill(cfg['accessCode'])
    p.get_by_role('button',name='Войти в игру').click()
    step(p,'#lobby')
    profile(p,cfg)
    sign_in(p,'NativeN3'+label.upper(),PASSWORD,register=True)
    p.goto(cfg['origin'],wait_until='domcontentloaded')
    step(p,'#lobby')
    step(p,'input[name=nick]').fill('Native N3 snake '+label)
    assert health(p)==[200,True]
    return p


def refusal(tunnel):
    try:
        with socket.create_connection(('127.0.0.1',tunnel.port),timeout=1):
            raise AssertionError('proxy listener still accepts TCP')
    except ConnectionRefusedError:
        pass


def run_case(browser,case):
    plan=CASE[case]
    with local_fixture('enabled') as (cfg,audit):
        origin=urlparse(cfg['origin'])
        tunnels={label:Tunnel(origin.port) for label in ('a','b')}
        pages={};counters={};errors=[]
        try:
            for label,w in (('a',1280),('b',390)):
                pages[label]=setup(browser,cfg,tunnels[label],label,w,counters,errors)
            a,b=pages['a'],pages['b']
            step(a,'#room-mode').select_option('timed')
            step(a,'#submit').click()
            step(a,'#status','В сети')
            first=locator(a)
            step(b,'#friend-code').fill(first['room'])
            step(b,'#submit').click()
            step(b,'#status','В сети')
            seats={label:locator(page) for label,page in pages.items()}
            assert seats['a']['room']==seats['b']['room'] and seats['a']['id']!=seats['b']['id']
            step(a,'#round-start').click()
            for p in (a,b):
                expect(p.locator('#round-clock')).to_have_text(re.compile(r'^\d+:\d\d$'),timeout=8500)
            if case=='expiry70':a.bring_to_front()
            elif case=='single15':b.bring_to_front()
            for label in plan['cut']:tunnels[label].cut(plan['seconds'])
            survivor_labels=set(pages)-set(plan['cut'])
            for label in plan['cut']:
                refusal(tunnels[label])
                assert health(pages[label])==[None,'TypeError']
            for label in survivor_labels:
                assert health(pages[label])==[200,True]
                step(pages[label],'#status','В сети')
            for label in plan['cut']:
                p=pages[label]
                p.wait_for_function('() => Boolean(window.n3Ui?.off)',timeout=6000)
                state=p.evaluate('window.n3Ui')
                assert state['disabled'] and state['overlay'] and state['inPlay'],state
            survivor=pages[next(iter(survivor_labels))] if survivor_labels else None
            peer_final=result(survivor) if survivor else None
            if peer_final is not None:
                assert len(peer_final)==2
                assert all(tunnels[label].rebound_at is None for label in plan['cut'])
            if case=='expiry70':
                expect(a.locator('#lobby')).to_be_visible(timeout=69000)
                expect(a.locator('#game')).to_be_hidden()
                step(a,'#lobby-status','Связь не восстановилась')
                expect(a.locator('#submit')).to_be_enabled()
                assert tunnels['a'].rebound_at is None
                refusal(tunnels['a'])
                assert locator(a) is None
                stopped_counts=dict(counters['a'])
            end=time.monotonic()+80
            while any(tunnels[label].rebound_at is None for label in plan['cut']):
                if time.monotonic()>end:raise AssertionError('tunnels never reopened')
                a.wait_for_timeout(70)
            durations={label:round((tunnels[label].rebound_at-tunnels[label].closed_at)*1000) for label in plan['cut']}
            assert all(plan['seconds']*1000-20<=ms<=plan['seconds']*1000+1200 for ms in durations.values()),durations
            if case=='expiry70':
                # Chromium must not automatically join/resume when transport
                # comes back. The observation exceeds one cap backoff.
                for _ in range(12):
                    if health(a)==[200,True]:break
                    a.wait_for_timeout(330)
                else:raise AssertionError('Chromium did not reach restored transport')
                assert counters['a']==stopped_counts
                # Deliberately test the old seat while the original signed
                # 75 s resume cookie is still present, so the 401 proves
                # server-side expiry rather than browser cookie expiration.
                old=seats['a'];resume_path='/room/'+old['room']+'/resume'
                cookie_name='snake_resume_'+old['id']
                assert any(c['name']==cookie_name and c['secure'] and c['httpOnly']
                           for c in a.context.cookies(cfg['origin']+resume_path))
                with a.expect_request(lambda r:r.url==cfg['origin']+resume_path and r.method=='POST') as explicit:
                    denial=api(a,resume_path,{'id':old['id']})
                cookie_header=explicit.value.header_value('cookie') or ''
                assert any(x.strip().startswith(cookie_name+'=') for x in cookie_header.split(';'))
                assert denial=={'code':401,'body':{'error':'session_unavailable'}}
                cut_summary=dict(counters['a'])
                assert cut_summary==dict(stopped_counts,resume=1)
                a.wait_for_timeout(3650)
                expect(a.locator('#lobby')).to_be_visible()
                expect(a.locator('#game')).to_be_hidden()
                assert locator(a) is None and counters['a']==cut_summary
                assert locator(b)==seats['b'] and result(b)==peer_final
            else:
                for label in plan['cut']:
                    p=pages[label]
                    p.wait_for_function('() => Boolean(window.n3Ui?.onlineAfter)',timeout=9500)
                    assert health(p)==[200,True] and locator(p)==seats[label]
                assert locator(a)==seats['a'] and locator(b)==seats['b']
                ya,yb=result(a),result(b)
                assert ya==yb and len(ya)==2
                if peer_final is not None:assert ya==peer_final
            summary={label:dict(count) for label,count in counters.items()}
            if case=='expiry70':summary['a']=stopped_counts
            assert all(c['join']==1 and c['resume']==0 and c['stream']>=1 for c in summary.values()),summary
            assert all(summary[label]['stream']>=2 and summary[label]['streamFailures']>=1 for label in plan['cut']),summary
            wallet(a);wallet(b)
            assert not errors,errors
        finally:
            try:
                for p in pages.values():p.context.close()
            finally:
                for tunnel in tunnels.values():tunnel.close()
    assert audit=={'balances':[110,110],'ledger':2,'finals':1},audit
    return {'case':case,'closedMs':durations,'closedTcpPairs':{label:tunnels[label].closed_pairs for label in plan['cut']},
      'sameSeatsAndVisibleFinal':case!='expiry70','survivorFinalStable':peer_final is not None,
      'lobbyNoAutoResumeAndExplicitExpiredSeatDenied':case=='expiry70','requests':summary,
      'pgAudit':audit,'sourceSha256':HASHES,'chromium':browser.version,'viewports':[1280,390]}


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--case',choices=[*CASE,'all'],default='all')
    args=parser.parse_args()
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),headless=True,args=['--disable-dev-shm-usage'])
        for case in (CASE if args.case=='all' else [args.case]):
            print(json.dumps(run_case(browser,case)),flush=True)
        browser.close()
