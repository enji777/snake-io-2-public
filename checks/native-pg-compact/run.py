"""Real Chromium browser proof of native HTTPS/PG compact-wire offer and fallback."""
import json
import os
import re
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent/'native-pg-accounts'))
from run import local_fixture as account_fixture, api, step, player, profile, sign_in  # noqa: E402

# Shared process/cleanup runner, separate local factory, no production URLs.
import run as common  # noqa: E402
common.FIXTURE=HERE/'fixture.mjs'

COMPACT='deltas8-v3'
PAGE='/?wire='+COMPACT
CLIENT='/client-compact-v3.js'
CODEC='/snapshot-wire-v3.js'
PROBE=(HERE/'observe.js').read_text()
PASSWORD='disposable-compact-browser-proof-51'


def sample(p, decode=False):
    return p.evaluate("""async decode => {
      const r=structuredClone(window.wireFixture());
      if(decode){
        const {decodeSnapshot}=await import('/snapshot-wire-v3.js');
        for(const rec of r.streams)for(const row of rec.frames){
          row.packed=row.frame.wire==='deltas8-v3';
          row.frame=decodeSnapshot(row.frame);
        }
      }
      return r;
    }""", decode)


def document_path(p,cfg,path):
    return p.goto(cfg['origin']+path,wait_until='domcontentloaded')


def default_off(browser):
    with account_fixture('disabled') as (cfg,audit):
        p=player(browser,cfg,390)
        document_path(p,cfg,PAGE)
        step(p,'#lobby')
        assert p.locator('script[src="/client.js"]').count()==1
        assert p.locator(f'script[src="{CLIENT}"]').count()==0
        for path in (CLIENT,CODEC):
            assert p.evaluate('async path => (await fetch(path)).status',path)==404
        p.context.close()
    assert audit=={}


def browser_page(browser,cfg,width,username,compact,inject=False):
    context=browser.new_context(viewport={'width':width,'height':844},has_touch=width<400,is_mobile=width<400,
                                ignore_https_errors=True)
    p=context.new_page()
    document_path(p,cfg,'/')
    step(p,'#code').fill(cfg['accessCode'])
    p.get_by_role('button',name='Войти в игру').click()
    step(p,'#lobby')
    profile(p,cfg)
    sign_in(p,username,PASSWORD,register=True)
    p.add_init_script('const INJECT='+str(inject).lower()+';\n'+PROBE)
    document_path(p,cfg,PAGE if compact else '/')
    step(p,'#lobby')
    assert p.locator(f'script[src="{CLIENT if compact else "/client.js"}"]').count()==1
    return p


def new_case(old,cfg,width,compact,inject=False):
    p=old.context.new_page()
    p.set_viewport_size({'width':width,'height':844})
    p.add_init_script('const INJECT='+str(inject).lower()+';\n'+PROBE)
    document_path(p,cfg,PAGE if compact else '/')
    step(p,'#lobby')
    old.close()
    return p


def start_round(a,b):
    step(a,'input[name=nick]').fill('Native compact fixture')
    step(b,'input[name=nick]').fill('Native legacy fixture')
    step(a,'#room-mode').select_option('timed')
    step(a,'#submit').click()
    code=step(a,'#room-code').inner_text()
    assert re.fullmatch(r'[A-HJ-NP-Z2-9]{6}',code)
    step(b,'#friend-code').fill(code)
    step(b,'#submit').click()
    for p in (a,b):
        step(p,'#room-code',code)
        step(p,'#status','В сети')
    # The current client guards Start against a roster change. A peer can
    # already be online while the host still paints its preceding solo view.
    expect(a.locator('#waiting-roster-list li')).to_have_count(2)
    expect(a.locator('#waiting-roster-list .waiting-roster-link')).to_have_count(0)
    with a.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/start-round')) as started:
        step(a,'#round-start').click()
    assert started.value.status==200,started.value.status
    for p in (a,b):
        expect(p.locator('#round-clock')).to_have_text(re.compile(r'^\d+:\d\d$'),timeout=8500)
    return code


def check_result(a,b):
    for p in (a,b):expect(p.locator('#round-results')).to_be_visible(timeout=16000)
    results=lambda p:[item.replace(' (ты)','') for item in p.locator('#round-results li').all_text_contents()]
    assert results(a)==results(b) and len(results(a))==2
    for p in (a,b):
        p.wait_for_function("() => wireFixture().streams.some(s=>s.frames.some(r=>r.frame.round.phase==='finished'))")


def notice_wallet(a,b,balance,history):
    for p in (a,b):
        for _ in range(25):
            wallet=api(p,'/api/account/me')
            if wallet['code']==200 and wallet['body']['balance']==balance:break
            p.wait_for_timeout(120)
        assert wallet['code']==200
        assert wallet['body']['balance']==balance and len(wallet['body']['recentMatches'])==history
        assert all(m['coins']==10 for m in wallet['body']['recentMatches'])


def paired(a,b,last=False):
    av,bv=sample(a,True),sample(b)
    assert not av['capped'] and not bv['capped']
    def frames(rows):
        return {r['frame']['tick']:r for r in rows['frames'] if r['frame']['round']['phase']=='active'}
    def final(rows):
        return next(r['frame']['round'] for r in rows['frames'] if r['frame']['round']['phase']=='finished')
    if not last:
        assert len(av['streams'])==len(bv['streams'])==1
    ax,bx=av['streams'][-1],bv['streams'][0]
    assert final(ax)==final(bx)
    a_frames,b_frames=frames(ax),frames(bx)
    match=sorted(set(a_frames)&set(b_frames))
    assert len(match)>20
    assert all(a_frames[t]['frame']==b_frames[t]['frame'] for t in match)
    assert all('wire' not in b_frames[t]['frame'] for t in match)
    return ax,bx,match,sum(a_frames[t]['bytes'] for t in match),sum(b_frames[t]['bytes'] for t in match)


def input_after_fallback(p):
    # This browser has touch enabled from its context. Deliver real CDP touch
    # input, not a crafted direct request; record actual app /input and SSE ACK.
    seat=p.evaluate("() => JSON.parse(sessionStorage.getItem('snake.resume.v1')).id")
    ack=p.evaluate("""id => {const rows=wireFixture().streams.at(-1).frames;
      return rows.at(-1).frame.players.find(x=>x.id===id).ack;}""",seat)
    board=step(p,'#board').bounding_box()
    client=p.context.new_cdp_session(p)
    def touch(kind,x=0,y=0):
        points=[] if kind=='touchEnd' else [{'x':x,'y':y,'id':0}]
        client.send('Input.dispatchTouchEvent',{'type':kind,'touchPoints':points})
    try:
        x,y=board['x']+board['width']*.75,board['y']+board['height']*.48
        touch('touchStart',x,y)
        touch('touchMove',x-24,y-36)
        touch('touchEnd')
    finally:
        client.detach()
    p.wait_for_function("""({id,ack}) => {
      const current=wireFixture();
      const seq=current.inputs.find(row=>row.after&&row.trustedTouch>0&&row.status===200&&row.sequence>ack);
      return seq&&current.streams.at(-1).frames.some(r=>r.frame.players.find(p=>p.id===id)?.ack>=seq.sequence);
    }""",arg={'id':seat,'ack':ack},timeout=4500)


def enabled(browser):
    with account_fixture('enabled') as (cfg,audit):
        anon=browser.new_page(ignore_https_errors=True)
        for path in (CLIENT,CODEC):assert document_path(anon,cfg,path).status==401
        anon.close()
        a=browser_page(browser,cfg,390,'CompactBrowserAlice',True)
        b=browser_page(browser,cfg,1280,'CompactBrowserBob',False)
        start_round(a,b); check_result(a,b)
        ax,bx,ticks,compact_bytes,legacy_bytes=paired(a,b)
        assert ax['offer']==COMPACT and bx['offer'] is None
        assert ax['taggedActive']>=len(ticks) and compact_bytes<legacy_bytes
        initial_ticks=len(ticks)
        notice_wallet(a,b,110,1)
        a,b=new_case(a,cfg,390,True,True),new_case(b,cfg,1280,False)
        code=start_round(a,b)
        before=a.evaluate("() => sessionStorage.getItem('snake.resume.v1')")
        a.wait_for_function("""() => {const r=wireFixture();return r.changed===1&&r.streams.length>=2
          &&r.streams.at(-1).frames.some(f=>f.frame.round.phase==='active');}""",timeout=6000)
        step(a,'#status','В сети')
        step(a,'#room-code',code)
        assert a.evaluate("() => sessionStorage.getItem('snake.resume.v1')")==before
        input_after_fallback(a)
        check_result(a,b)
        ax,bx,ticks,fallback_bytes,legacy_after_bytes=paired(a,b,True)
        observed=sample(a)
        first,last=observed['streams']
        assert observed['changed']==1 and observed['resumes']==0 and observed['admissions']==1
        assert [first['offer'],last['offer']]==[COMPACT,None]
        assert all(r['sameBearer'] and r['samePath'] and r['status']==200 for r in (first,last))
        assert first['taggedActive']>=20 and last['taggedActive']==0
        assert fallback_bytes==legacy_after_bytes
        notice_wallet(a,b,120,2)
        a.context.close();b.context.close()
    assert audit=={'balances':[120,120],'ledger':4,'finals':2},audit
    return {'pairedActiveTicks':initial_ticks,'legacySnapshotSseBytes':legacy_bytes,
            'compactSnapshotSseBytes':compact_bytes,'snapshotSavingsPct':round(100*(1-compact_bytes/legacy_bytes),2),
            'fallbackPairedActiveTicks':len(ticks),'fallbackSnapshotSseBytesEach':fallback_bytes,
            'fallback':'one malformed browser-only compact frame; same bearer/seat; ordinary JSON and live touch ACK',
            'payout':'two canonical finals per player; two receipts and four +10 ledger entries'}


if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),headless=True,args=['--disable-dev-shm-usage'])
        default_off(browser)
        result=enabled(browser)
        result.update({'chromium':browser.version,'viewports':[390,1280],'defaultOff':True})
        print(json.dumps(result));browser.close()
