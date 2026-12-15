"""Exact current bundle, local Chromium QA-17. No product files altered."""
from argparse import ArgumentParser
from contextlib import contextmanager
import hashlib
import json
import math
import os
from pathlib import Path
import re
import select
import subprocess
import sys
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

HERE=Path(__file__).resolve().parent
BASE=HERE.parents[1]
FIXTURE_FILES=('server.mjs','online/server.mjs','online/public/client.js','online/public/index.html','unified/shell.js')
ROOM=re.compile(r'^[A-HJ-NP-Z2-9]{6}$')
PATH=re.compile(r'^/room/[A-HJ-NP-Z2-9]{6}/input$')
CLOCK=re.compile(r'^\d+:\d\d$')
OBSERVE=(HERE/'observe.js').read_text()
STAGE='startup'


def digest(path):
    return hashlib.sha256((BASE/path).read_bytes()).hexdigest()


@contextmanager
def app(fixture='fixture.mjs',origin_key='origin'):
    proc=subprocess.Popen(['node',str(HERE/fixture)],stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    try:
        assert select.select([proc.stdout],[],[],9)[0], 'loopback fixture did not start'
        origin=json.loads(proc.stdout.readline())[origin_key]
        assert re.fullmatch(r'http://127\.0\.0\.1:[1-9][0-9]{1,4}',origin)
        yield origin
    finally:
        if proc.poll() is None:proc.terminate()
        try:
            _,err=proc.communicate(timeout=9)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.communicate()
            raise
        assert proc.returncode==0,(proc.returncode,err)


@contextmanager
def actor(browser,origin,width,touch=False,init_script=None):
    context=browser.new_context(viewport={'width':width,'height':844},has_touch=touch,
                                is_mobile=touch,locale='ru-RU',service_workers='block')
    context.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
    page=context.new_page()
    geometry=None
    if touch and browser.browser_type.name=='chromium':
        geometry=context.new_cdp_session(page)
        geometry.send('Emulation.setTouchEmulationEnabled',{'enabled':True,'maxTouchPoints':2})
    if init_script:page.add_init_script(init_script)
    page.add_init_script(OBSERVE)
    errors,events=[],[]
    page.on('pageerror',lambda _:errors.append(1))
    page.on('request',lambda r: (events.append(urlsplit(r.url).path.split('/')[-1]) if
        r.method=='POST' and (urlsplit(r.url).path=='/room' or
          urlsplit(r.url).path.endswith(('/start-round','/resume','/leave'))) else None))
    try:
        page.goto(origin+'/',wait_until='domcontentloaded')
        expect(page.locator('#lobby')).to_be_visible(timeout=5000)
        assert page.evaluate('innerWidth')==width
        if geometry:assert page.evaluate('navigator.maxTouchPoints')>=2
        # Playwright WebKit Linux emits trusted taps and exposes coarse input
        # media in this mode, even though its physical touch count is zero.
        elif touch:assert page.evaluate("matchMedia('(pointer:coarse)').matches")
        for path,filename in (('/client.js','online/public/client.js'),('/shell.js','unified/shell.js')):
            response=page.request.get(origin+path)
            assert response.status==200 and hashlib.sha256(response.body()).hexdigest()==digest(filename)
        yield page,events
        assert not errors
        assert page.evaluate('qaControls.errors')==0
    finally:
        try:page.evaluate('window.qaControlsClosing=true')
        except Exception:pass
        context.close()


def join(page,name,mode='timed',friend=None,touch=False):
    page.locator('[name=nick]').fill(name)
    if friend:
        page.locator('[name=room]').fill(friend)
    else:
        page.locator('#room-mode').select_option(mode)
    # The hidden board still contains the previous room during a new POST.
    # Bind this helper to the exact new admission, not a stale valid code.
    is_admission = lambda r: r.request.method=='POST' and urlsplit(r.url).path=='/room'
    with page.expect_response(is_admission,timeout=8500) as pending:
        page.locator('#submit').tap() if touch else page.locator('#submit').click()
    admitted=pending.value
    assert admitted.status==201,admitted.status
    code=admitted.json()['room']
    assert ROOM.fullmatch(code) and (not friend or code==friend)
    expect(page.locator('#game')).to_be_visible(timeout=5000)
    expect(page.locator('#room-code')).to_have_text(code,timeout=5000)
    expect(page.locator('#status')).to_have_text('В сети',timeout=6500)
    return code


def press_record(request):
    if request.method=='POST' and PATH.fullmatch(urlsplit(request.url).path):
        data=request.post_data_json
        if isinstance(data,dict):return data
    return None


def accepted(page,act,boost,condition=lambda _:True):
    def match(response):
        if response.status!=200:return False
        command=press_record(response.request)
        return bool(command and command['boost'] is boost and condition(command))
    with page.expect_response(match,timeout=3800) as hit:act()
    cmd=press_record(hit.value.request)
    page.wait_for_function("""({seq,boost})=>{const s=qaControls.frame?.self;return s&&s.ack>=seq&&s.boost===boost}""",
                           arg={'seq':cmd['seq'],'boost':boost},timeout=3500)
    return cmd


def frame(page):
    return page.evaluate('qaControls.frame')


def facts(page):
    return page.evaluate('structuredClone(qaControls.events)')


def center(locator,px=.5,py=.5):
    box=locator.bounding_box()
    assert box, 'visible geometrical target required'
    return {'x':box['x']+box['width']*px,'y':box['y']+box['height']*py}


def result_list(page):
    return [s.replace(' (ты)','') for s in page.locator('#round-results li').all_text_contents()]


def keyboard_lobby(page):
    controls=['#shell-account-button','#arcade-arena-swap','#quick','#room-directory>summary','#solo',
              '#shell-classic-button','#arcade-skins','#arcade-profile','#arcade-help-link','#arcade-settings-link',
              'leaderboard','progress','#arcade-room-jump','#play-arena','#join-lesson>summary',
              'details.game-options>summary','[name=nick]','[name=room]','#room-mode','#room-name',
              '#room-access','#room-listing-make-open','#submit']
    # Layout's advertised tab order, including both the hero and the mode deck.
    aliases={'#shell-account-button':page.get_by_role('button',name='Войти / профиль'),
             'leaderboard':page.get_by_role('link',name='Таблица лидеров'),
             'progress':page.get_by_role('link',name='Прогресс и задания')}
    selectors=[aliases[selector] if selector in aliases else page.locator(selector) for selector in controls]
    for target in selectors:
        page.keyboard.press('Tab')
        expect(target).to_be_focused(timeout=1800)
    page.reload(wait_until='domcontentloaded')
    page.keyboard.press('Tab')
    profile=selectors[0]
    expect(profile).to_be_focused()
    assert profile.evaluate("""e=>e.matches(':focus-visible')&&parseFloat(getComputedStyle(e).outlineWidth)>0""")
    page.keyboard.press('Enter')
    dialog=page.get_by_role('dialog',name='Профиль и облики')
    expect(dialog).to_be_visible()
    expect(dialog.get_by_role('button',name='Закрыть профиль')).to_be_focused()
    page.keyboard.press('Escape')
    expect(dialog).to_be_hidden()
    expect(profile).to_be_focused()
    return len(selectors)


def safe_heading(page):
    state=frame(page)
    own,world=state['self'],state['world']
    target='ArrowRight' if own['x']<world['width']/2 else 'ArrowLeft'
    # Always begin by avoiding the nearest vertical wall. A zero-angle initial
    # rightward command may already be active, so do not insist on a new POST.
    page.locator('#board').focus()
    page.keyboard.press(target)


def desktop(browser,origin):
    global STAGE
    with actor(browser,origin,1280) as (page,mutations):
        STAGE='desktop-lobby-keyboard'
        order=keyboard_lobby(page)
        join(page,'LocalControlsDesktop','sandbox')
        board,boost=page.locator('#board'),page.locator('#boost')
        expect(boost).to_be_enabled()
        page.wait_for_function('() => qaControls.frame?.self?.alive===true')
        safe_heading(page)
        STAGE='desktop-keyboard-blur'
        c=page.context.new_cdp_session(page)
        c.send('Emulation.setFocusEmulationEnabled',{'enabled':False})
        window_id=c.send('Browser.getWindowForTarget')['windowId']
        page.bring_to_front()
        expect(board).to_be_focused()
        accepted(page,lambda:page.keyboard.down('Space'),True)
        mark=len(facts(page))
        try:
            accepted(page,lambda:c.send('Browser.setWindowBounds',
              {'windowId':window_id,'bounds':{'windowState':'minimized'}}),False)
            expect(boost).to_have_attribute('aria-pressed','false')
            edge=facts(page)[mark:]
            assert any(row['kind']=='windowBlur' and row['trusted'] for row in edge)
            assert not page.evaluate('document.hasFocus()')
            assert not any(row['kind']=='keyup' for row in edge)
            hidden=page.evaluate('document.hidden')
        finally:
            c.send('Browser.setWindowBounds',{'windowId':window_id,'bounds':{'windowState':'normal'}})
        page.bring_to_front();page.keyboard.up('Space');board.focus()
        accepted(page,lambda:page.keyboard.down('Space'),True)
        accepted(page,lambda:page.keyboard.up('Space'),False)
        STAGE='desktop-primary-auxiliary-chord'
        point=center(boost)
        def button(kind,which,buttons):
            c.send('Input.dispatchMouseEvent',{'type':kind,'button':which,'buttons':buttons,
                     'clickCount':1,**point})
        c.send('Input.dispatchMouseEvent',{'type':'mouseMoved','button':'none','buttons':0,**point})
        accepted(page,lambda:button('mousePressed','left',1),True)
        button('mousePressed','right',3)
        expect(boost).to_have_attribute('aria-pressed','true')
        accepted(page,lambda:button('mouseReleased','left',2),False)
        expect(boost).to_have_attribute('aria-pressed','false')
        button('mouseReleased','right',0)
        assert mutations==['room']
        c.detach()
        return {'menuTabStops':order,'profileEscapeReturnsFocus':True,'trustedWindowBlurReleasedHeldSpace':True,
          'documentHiddenObservedDuringWindowMinimize':hidden,'keyboardWorksAfterWindowRestore':True,
          'primaryMouseReleaseAcknowledgedWithAuxiliaryStillHeld':True}


def mobile(browser,origin):
    global STAGE
    STAGE='mobile-browser-context'
    with actor(browser,origin,390,True) as (touch,own_mutations),actor(browser,origin,1280) as (peer,peer_mutations):
        STAGE='mobile-viewport-and-settings'
        touch.set_viewport_size({'width':844,'height':390})
        assert touch.evaluate('innerWidth===844 && document.documentElement.scrollWidth<=845')
        touch.set_viewport_size({'width':390,'height':844})
        assert touch.evaluate('innerWidth===390 && document.documentElement.scrollWidth<=391')
        touch.locator('.game-options summary').tap()
        touch.locator('#pref-left').check()
        STAGE='mobile-online-join'
        room=join(touch,'LocalControlsTouch',touch=True)
        join(peer,'LocalControlsPeer',friend=room)
        peer.locator('#room-ready-toggle').click()
        expect(peer.locator('#room-ready-toggle')).to_have_attribute('aria-pressed','true')
        expect(touch.locator('#waiting-roster-list li[data-seat-state=ready]')).to_have_count(1)
        identities=[p.evaluate("sessionStorage.getItem('snake.resume.v1')") for p in (touch,peer)]
        assert all(identities) and identities[0]!=identities[1]
        touch.locator('#round-start').tap()
        board,boost,hud=touch.locator('#board'),touch.locator('#boost'),touch.locator('#leave')
        expect(boost).to_be_enabled(timeout=6500)
        expect(touch.locator('#round-clock')).to_have_text(CLOCK)
        expect(board).to_be_focused()
        for p in (touch,peer):
            p.wait_for_function("() => qaControls.frame?.phase==='active'&&qaControls.frame.self?.alive")
            safe_heading(p)
        box=boost.bounding_box()
        assert box and min(box['width'],box['height'])>=55.99
        # Left-hand layout is checked by HUD order + actual position, not assumed from the checkbox.
        assert boost.evaluate('e=>e.parentElement.firstElementChild===e')
        assert box['x']<touch.evaluate('innerWidth')/2
        cd=touch.context.new_cdp_session(touch)
        def send(kind,points):
            cd.send('Input.dispatchTouchEvent',{'type':kind,'touchPoints':points})
        boost_contact={**center(boost),'id':11}
        f=frame(touch)
        side=.27 if f['self']['x']>f['world']['width']/2 else .73
        aim1={**center(board,side,.24),'id':22}
        aim2={**center(board,side,.76),'id':22}
        STAGE='mobile-two-independent-contacts'
        initial=accepted(touch,lambda:send('touchStart',[boost_contact]),True)
        with touch.expect_response(lambda r:r.status==200 and bool((cmd:=press_record(r.request)) and cmd['boost'] is True and cmd['seq']>initial['seq']),timeout=3800) as moved:
            send('touchStart',[boost_contact,aim1])
            send('touchMove',[boost_contact,aim2])
        cmd=press_record(moved.value.request)
        touch.wait_for_function("""({seq,boost})=>{const s=qaControls.frame?.self;return s&&s.ack>=seq&&s.boost===boost}""",
                               arg={'seq':cmd['seq'],'boost':True},timeout=3500)
        assert abs(math.atan2(math.sin(cmd['angle']-initial['angle']),math.cos(cmd['angle']-initial['angle'])))>.02
        assert any(e['kind']=='pointerdown' and e['target']=='board' and e['trusted'] for e in facts(touch))
        expect(boost).to_have_attribute('aria-pressed','true')
        STAGE='mobile-pointercancel'
        edge=len(facts(touch))
        accepted(touch,lambda:send('touchCancel',[]),False)
        assert any(e['kind']=='pointercancel' and e['target']=='boost' and e['trusted'] for e in facts(touch)[edge:])
        expect(boost).to_have_attribute('aria-pressed','false')

        STAGE='mobile-held-touch-focus-and-online-clock'
        board.focus()
        accepted(touch,lambda:send('touchStart',[boost_contact]),True)
        mark=len(facts(touch));before=frame(peer)
        assert before['phase']=='active'
        accepted(touch,lambda:touch.keyboard.press('Shift+Tab'),False)
        expect(hud).to_be_focused(timeout=2500)
        focus_edge=facts(touch)[mark:]
        assert any(e['kind']=='focusin' and e['target']=='leave' and e['trusted'] for e in focus_edge)
        assert not any(e['kind']=='touchend' for e in focus_edge)
        assert touch.evaluate('document.visibilityState')=='visible'
        peer.wait_for_function("""({tick,leftMs})=>qaControls.frame.phase==='active'&&
           qaControls.frame.tick>=tick+8&&qaControls.frame.leftMs<=leftMs-320""",arg=before,timeout=4000)
        clock=frame(peer)
        assert clock['leftMs']<before['leftMs']
        send('touchEnd',[])
        touch.keyboard.press('Tab')
        expect(board).to_be_focused(timeout=2500)
        accepted(touch,lambda:send('touchStart',[boost_contact]),True)
        accepted(touch,lambda:send('touchEnd',[]),False)
        STAGE='mobile-same-online-result'
        for page,identity in zip((touch,peer),identities):
            expect(page.locator('#round-results li')).to_have_count(2,timeout=23000)
            assert page.evaluate("sessionStorage.getItem('snake.resume.v1')")==identity
        assert result_list(touch)==result_list(peer)
        assert own_mutations==['room','start-round'] and peer_mutations==['room']
        cd.detach()
        return {'portraitCssPx':390,'landscapeCssPx':[844,390],'noHorizontalMenuOverflow':True,
          'leftHandBoostTargetCssPx':[round(box['width'],2),round(box['height'],2)],
          'aimWhileIndependentBoostHeld':True,'authoritativeUnboostOnTrustedPointerCancel':True,
          'hudFocusReleasedHeldTouchBeforeTouchEnd':True,'boostWorksOnArenaFocusReturn':True,
          'peerTickAdvanceDuringFocusTransfer':clock['tick']-before['tick'],
          'peerTimeDecreaseMsDuringFocusTransfer':before['leftMs']-clock['leftMs'],
          'sameSeatsAndVisibleResult':True,'automaticNewJoinOrResume':0}


if __name__=='__main__':
    parser=ArgumentParser()
    parser.add_argument('--scope',choices=('all','lobby','mobile'),default='all',
                        help='Select a local scenario; only all includes the desktop window blur.')
    scope=parser.parse_args().scope
    source_before={path:digest(path) for path in FIXTURE_FILES}
    try:
        with app() as origin,sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM') or os.environ.get('CHROMIUM_PATH'),
              headless=True,args=['--disable-dev-shm-usage','--no-proxy-server'])
            try:
                results={}
                if scope=='all':results['desktop']=desktop(browser,origin)
                if scope=='lobby':
                    STAGE='desktop-lobby-keyboard'
                    with actor(browser,origin,1280) as (page,_):
                        results['lobby']={'menuTabStops':keyboard_lobby(page),'profileEscapeReturnsFocus':True}
                if scope in ('all','mobile'):results['mobile']=mobile(browser,origin)
                version=browser.version
            finally:browser.close()
        assert source_before=={path:digest(path) for path in FIXTURE_FILES}
        print(json.dumps({'chromium':version,'clientSha256':source_before['online/public/client.js'],
          **results,'scenario':scope,'scope':'local Chromium; no hidden-tab or physical phone claim'}),flush=True)
    except Exception as error:
        print(json.dumps({'status':'unverified','stage':STAGE,'category':type(error).__name__}),flush=True)
        if os.environ.get('SNAKE_QA_CONTROLS_DEBUG')=='1':raise
        sys.exit(1)
