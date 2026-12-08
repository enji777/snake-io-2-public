from contextlib import contextmanager
import json, os, re, select, subprocess, sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
here=Path(__file__).resolve().parent

@contextmanager
def serve():
    p=subprocess.Popen(['node',str(here/'serve.mjs')],
                       stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        assert select.select([p.stdout],[],[],9)[0]
        yield 'http://127.0.0.1:'+str(json.loads(p.stdout.readline())['port'])
    finally:
        if p.poll() is None: p.terminate()
        _,err=p.communicate(timeout=9)
        assert p.returncode==0,err

def guest(browser,origin,width):
    c=browser.new_context(viewport=dict(width=width,height=844),has_touch=True,is_mobile=width<400,service_workers='block')
    c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
    p=c.new_page()
    p.set_default_timeout(7000)
    gate=c.request.post(origin+'/access',form={'code':'synthetic-cutover-fixture-code'},max_redirects=0)
    assert gate.status==303,gate.status
    p.goto(origin+'/',wait_until='domcontentloaded')
    expect(p.locator('#lobby')).to_be_visible()
    return p

def create_host(p):
    previous=p.locator('#room-code').text_content()
    p.locator('#room-access').select_option('open')
    p.locator('#submit').click()
    if previous:
        expect(p.locator('#room-code')).not_to_have_text(previous)
    expect(p.locator('#room-code')).to_have_text(re.compile(r'^[A-Z2-9]{6}$'))
    return p.locator('#room-code').inner_text()


def case(browser,origin,width):
    host=guest(browser,origin,1280); ice=guest(browser,origin,1280)
    viewer=guest(browser,origin,width); partner=guest(browser,origin,1280)
    code=create_host(host)
    ice.locator('#play-arena').select_option('ice')
    with ice.expect_response(lambda r:r.url==origin+'/room' and r.request.method=='POST') as admitted:
        ice.locator('#quick').click()
    assert admitted.value.status==201
    ice_code=admitted.value.json()['room']
    expect(ice.locator('#status')).to_have_text('В сети')
    browse=viewer.locator('#lobby-browse-existing-rooms')
    attempts=[];classic_reads=[]
    viewer.on('request',lambda r:classic_reads.append(r.method) if r.url==origin+'/offline?embed=1' else None)
    viewer.on('request',lambda r:attempts.append(r.method) if r.method=='POST' and r.url==origin+'/room' else None)
    for index,(trigger,prefix) in enumerate((
        ('#quick','Новый быстрый матч сейчас не открыть.'),
        ('#solo','Новую онлайн-тренировку сейчас не открыть.'),
        ('#submit','Сейчас нельзя открыть новую комнату.'),
    ),start=1):
        with viewer.expect_response(lambda r:r.url==origin+'/room' and r.request.method=='POST') as rejected:
            viewer.locator(trigger).tap()
        assert rejected.value.status==503 and rejected.value.json()['error']=='room_limit'
        expect(viewer.locator('#lobby-status')).to_have_text(prefix+' Проверь существующие комнаты в списке.')
        expect(browse).to_be_visible()
        hint=viewer.locator('#lobby-capacity-hint')
        expect(hint).to_be_visible()
        expect(hint.locator('#lobby-capacity-copy')).to_have_text(prefix)
        assert hint.evaluate('(el,selector)=>el.previousElementSibling.matches(selector)',trigger)
        assert browse.bounding_box()['height']>=44
        assert viewer.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        assert len(attempts)==index
        classic=viewer.locator('#lobby-capacity-classic')
        if trigger=='#solo':
            expect(classic).to_be_visible()
            assert not classic_reads
            classic.tap()
            expect(viewer.locator('#shell-classic')).to_be_visible()
            expect(viewer.frame_locator('#shell-classic-frame').get_by_role('button',name='Играть',exact=True)).to_be_visible()
            viewer.locator('[data-shell-close="shell-classic"]').tap()
            expect(viewer.locator('#shell-classic')).to_be_hidden()
            expect(classic).to_be_focused()
            assert classic_reads==['GET'] and len(attempts)==index
        else:expect(classic).to_be_hidden()
    browse.tap()
    expect(viewer.locator('#room-directory summary')).to_be_focused()
    card=viewer.locator(f'button[data-room-code="{code}"]')
    expect(card).to_be_enabled()
    expect(viewer.locator(f'button[data-room-code="{ice_code}"]')).to_have_count(0)
    assert len(attempts)==3
    card.tap()
    expect(viewer.locator('#room-code')).to_have_text(code)
    assert len(attempts)==4
    partner.locator('#play-arena').select_option('ice')
    with partner.expect_response(lambda r:r.url==origin+'/room' and r.request.method=='POST') as paired:
        partner.locator('#quick').click()
    assert paired.value.status==201 and paired.value.json()['room']==ice_code
    expect(partner.locator('#status')).to_have_text('В сети')
    for page in [host,ice,viewer,partner]:page.context.close()
    return dict(width=width,engine=browser.version,modeSpecificRefusals=3,classicExplicitTrainingOnly=True,contextualTouchAction=True,shortcutReadOnly=True,existingRoomJoined=True,matchingQuickReusedBudget=True)

with sync_playwright() as pw:
    engine=os.getenv('SNAKE_QA_ENGINE','chromium')
    extra={'args':['--no-sandbox','--no-proxy-server','--disable-dev-shm-usage']} if engine=='chromium' else {}
    widths=[int(w) for w in sys.argv[1:]] or [320 if engine=='chromium' else 390]
    with getattr(pw,engine).launch(executable_path=os.environ['SNAKE_QA_BROWSER'],**extra) as browser:
        rows=[]
        for width in widths:
            with serve() as origin:
                rows.append(case(browser,origin,width))
    print(json.dumps(rows))
