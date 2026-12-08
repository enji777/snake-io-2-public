"""Real Chromium closes a room while a genuine earlier response is held."""
import json
import os
import re
from urllib.parse import urlparse
from playwright.sync_api import expect, sync_playwright
from run import app, actor, join

ROUTE=re.compile(r'^/room/[A-HJ-NP-Z2-9]{6}/(?:respawn|start-round)$')

def hold(page,origin):
    pending={}
    def capture(route):
        path=urlparse(route.request.url).path
        if route.request.url!=origin+path or not ROUTE.fullmatch(path) or route.request.method!='POST':
            route.abort();return
        assert path not in pending
        reply=route.fetch(max_redirects=0,timeout=4000)
        assert reply.status==200,reply.status
        pending[path]=(route,reply)
    page.route(re.compile(re.escape(origin)+r'/room/[A-HJ-NP-Z2-9]{6}/(?:respawn|start-round)$'),capture)
    return pending

def has_pending(page,pending,path):
    for _ in range(90):
        if path in pending:return
        page.wait_for_timeout(30)
    raise AssertionError('request did not reach isolated server')

def release(page,pending,path):
    route,reply=pending.pop(path)
    with page.expect_response(lambda r:urlparse(r.url).path==path and r.request.method=='POST') as sent:
        route.fulfill(response=reply)
    assert sent.value.status==200

def enter(page,name,mode):
    join(page,name,mode)
    expect(page.locator('#game')).to_be_visible()
    expect(page.locator('#lobby')).to_be_hidden()

def exit_to_menu(page,room):
    page.evaluate("room => (window.qaControlsExpectedClosedStreams??=new Set()).add('/room/'+room+'/stream')",room)
    page.locator('#leave').click()
    expect(page.locator('#lobby')).to_be_visible()

def respawn(browser,origin):
    with actor(browser,origin,1366) as (page,_):
        held=hold(page,origin)
        wire=[]
        page.on('request',lambda r:wire.append((urlparse(r.url).path,bool(r.post_data_json['boost'])))
                if r.method=='POST' and r.url.endswith('/input') else None)
        enter(page,'OldSandbox','sandbox')
        old=page.locator('#room-code').inner_text()
        button=page.locator('#respawn')
        expect(button).to_be_visible(timeout=14000)
        button.click()
        path=f'/room/{old}/respawn'
        has_pending(page,held,path)
        exit_to_menu(page,old)
        enter(page,'NewSandbox','sandbox')
        new=page.locator('#room-code').inner_text()
        assert old!=new
        page.locator('#board').focus();page.keyboard.down('Space')
        page.wait_for_function('()=>qaControls.frame?.self?.boost===true',timeout=2000)
        expect(page.locator('#boost')).to_have_attribute('aria-pressed','true')
        mark=len(wire)
        release(page,held,path)
        # Ensure the async handler ran, not merely that the network response arrived.
        page.wait_for_timeout(190)
        assert page.locator('#boost').get_attribute('aria-pressed')=='true','old respawn cancelled new boost'
        assert (f'/room/{new}/input',False) not in wire[mark:],'old respawn emitted new unboost'
        assert page.evaluate('qaControls.frame?.self?.boost===true')
        page.keyboard.up('Space')
        page.wait_for_function('()=>qaControls.frame?.self?.boost===false',timeout=2000)
        assert not held

def start(browser,origin):
    with actor(browser,origin,1366) as (page,_):
        held=hold(page,origin);button=page.locator('#round-start')
        enter(page,'OldTimed','timed')
        old=page.locator('#room-code').inner_text()
        button.click()
        path=f'/room/{old}/start-round'
        has_pending(page,held,path)
        expect(button).to_be_disabled()
        exit_to_menu(page,old)
        enter(page,'NewTimed','timed')
        new=page.locator('#room-code').inner_text()
        assert old!=new
        assert button.is_enabled(),'old start left the new room button disabled'
        button.click()
        second=f'/room/{new}/start-round'
        has_pending(page,held,second)
        expect(button).to_be_disabled()
        release(page,held,path)
        page.wait_for_timeout(140)
        assert button.is_disabled(),'old start unlocked a new pending start'
        release(page,held,second)
        expect(button).to_be_enabled()
        page.wait_for_function("()=>qaControls.frame?.phase==='active'",timeout=3500)
        assert not held

with app() as origin,sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),headless=True,
                               args=['--no-proxy-server','--disable-dev-shm-usage'])
    section=os.environ.get('ROOM_ACTION_PROBE','both')
    assert section in ('respawn','start','both')
    if section in ('respawn','both'):respawn(browser,origin)
    if section in ('start','both'):start(browser,origin)
    print(json.dumps({'chromium':browser.version,'probed':section}))
    browser.close()
