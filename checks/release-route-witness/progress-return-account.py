"""Actual local cookies and account GETs, with synthetic hidden/visible events."""
import json
import os
import select
import subprocess
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
ROOT=Path(__file__).resolve().parents[2]
NODE="""import {makePublicBeta} from './deploy/public-beta.mjs';
 const app=makePublicBeta({secure:false});
 app.listen(0,'127.0.0.1',()=>console.log(app.address().port));
 process.once('SIGTERM',()=>void app.stop());"""
def register(page,name):
    assert page.evaluate("""async username=>(await fetch('/api/account/register',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({username,password:'local-fixture-88425'})
    })).status""",name)==201

def check(browser,origin,width):
    context=browser.new_context(viewport={'width':width,'height':844})
    try:
        page=context.new_page()
        page.add_init_script("""(()=>{let fake=false;
          Object.defineProperty(document,'hidden',{get:()=>fake});
          window.syntheticProgressVisibility=value=>{fake=value;document.dispatchEvent(new Event('visibilitychange'));};})();""")
        page.goto(origin+'/',wait_until='domcontentloaded')
        register(page,'ProgressFirst'+str(width))
        progress_url=origin+'/api/account/progress'
        page.goto(origin+'/progress',wait_until='domcontentloaded')
        content=page.locator('#content');name=page.locator('#name')
        expect(content).to_be_visible()
        name.fill('Иней на Луне')
        page.evaluate('syntheticProgressVisibility(true)')
        expect(content).to_be_hidden()
        with page.expect_response(lambda r:r.url==progress_url and r.request.method=='GET'):
            page.evaluate('syntheticProgressVisibility(false)')
        expect(content).to_be_visible()
        expect(name).to_have_value('Иней на Луне')
        page.evaluate('syntheticProgressVisibility(true)')
        expect(content).to_be_hidden()
        other=context.new_page();other.goto(origin+'/',wait_until='domcontentloaded')
        register(other,'ProgressSecond'+str(width))
        other.close()
        writes=[]
        page.on('request',lambda r:writes.append(r.method) if r.method=='POST' else None)
        with page.expect_response(lambda r:r.url==progress_url and r.request.method=='GET'):
            page.evaluate('syntheticProgressVisibility(false)')
        expect(page.locator('#msg')).to_contain_text('Аккаунт изменился')
        expect(page.locator('#progress-reopen')).to_be_visible()
        expect(content).to_be_hidden();expect(name).to_have_value('')
        assert writes==[]
        page.locator('#progress-reopen').click()
        expect(content).to_be_visible();expect(page.locator('#balance')).to_have_text('100')
        expect(name).to_have_value('')
        return dict(engine=browser.version,width=width,draftForSameAccount=True,sharedCookieSwitch=True,
                    explicitReopen=True,noWrites=True,visibility='synthetic')
    finally:
        context.close()
def check_first_load(browser, origin, width):
    context = browser.new_context(viewport={'width': width, 'height': 844})
    try:
        page = context.new_page()
        page.add_init_script("""(()=>{let fake=false;
          Object.defineProperty(document,'hidden',{get:()=>fake});
          window.syntheticProgressVisibility=value=>{fake=value;document.dispatchEvent(new Event('visibilitychange'));};})();""")
        page.goto(origin+'/', wait_until='domcontentloaded')
        register(page, 'FirstLoadOld'+str(width))
        url = origin+'/api/account/progress'
        held = []
        def hold(route):
            held.append((route, route.fetch()))
        page.route(url, hold)
        with page.expect_request(url):
            page.goto(origin+'/progress', wait_until='domcontentloaded')
        expect(page.locator('#content')).to_be_hidden()
        page.wait_for_timeout(100)
        assert len(held) == 1
        old_id = held[0][1].json()['accountId']
        page.evaluate('syntheticProgressVisibility(true)')
        other = context.new_page()
        other.goto(origin+'/', wait_until='domcontentloaded')
        register(other, 'FirstLoadNew'+str(width))
        new_id = other.request.get(url).json()['accountId']
        assert old_id != new_id
        other.close()
        page.evaluate('syntheticProgressVisibility(false)')
        old_route, old_reply = held[0]
        old_route.fulfill(response=old_reply)
        page.wait_for_timeout(250)
        assert page.locator('#content').is_hidden(), 'Old progress became visible before confirming the current account'
        assert len(held) == 2, 'No fresh GET after the tab returned'
        new_route, new_reply = held[1]
        assert new_reply.json()['accountId'] == new_id
        new_route.fulfill(response=new_reply)
        expect(page.locator('#content')).to_be_visible()
        expect(page.locator('#progress-reopen')).to_be_hidden()
        expect(page.locator('#balance')).to_have_text(str(new_reply.json()['balance']))
        return dict(engine=browser.version,width=width,initialStaleResponseStayedHidden=True,
                    independentReadOnReturn=True)
    finally:
        context.close()

def check_lobby_first_read(browser, origin, width):
    context = browser.new_context(viewport={'width': width, 'height': 844})
    try:
        page = context.new_page()
        page.add_init_script("""(()=>{let visibility='visible';
          Object.defineProperty(document,'visibilityState',{get:()=>visibility});
          window.syntheticLobbyVisibility=value=>{
            visibility=value;document.dispatchEvent(new Event('visibilitychange'));
          };})();""")
        setup = context.new_page()
        setup.goto(origin+'/', wait_until='domcontentloaded')
        register(setup, 'LobbyFirstOld'+str(width))
        setup.close()
        url = origin+'/api/account/me'
        held = []
        def hold(route):
            held.append((route, route.fetch()))
        page.route(url, hold)
        with page.expect_request(url):
            page.goto(origin+'/', wait_until='domcontentloaded')
        page.wait_for_timeout(220)
        initial = held.copy()
        assert initial
        old_name = initial[0][1].json()['name']
        page.evaluate("syntheticLobbyVisibility('hidden')")
        other = context.new_page()
        other.goto(origin+'/', wait_until='domcontentloaded')
        register(other, 'LobbyFirstNew'+str(width))
        other.close()
        page.evaluate("syntheticLobbyVisibility('visible')")
        for route, reply in initial:
            route.fulfill(response=reply)
        page.wait_for_timeout(250)
        assert page.locator('#shell-player').text_content()!=old_name, 'Stale lobby profile repainted after return'
        renewed = held[len(initial):]
        assert renewed, 'The return did not issue a fresh independent lobby read'
        new_name = renewed[-1][1].json()['name']
        assert old_name!=new_name
        for route, reply in renewed:
            route.fulfill(response=reply)
        expect(page.locator('#shell-player')).to_have_text(new_name)
        return dict(engine=browser.version,width=width,lobbyDiscardsBeforeBackground=True)
    finally:
        context.close()

if __name__=='__main__':
    child=subprocess.Popen(['node','--input-type=module','-e',NODE],cwd=ROOT,stdout=subprocess.PIPE,text=True)
    try:
        assert select.select([child.stdout],[],[],9)[0]
        origin='http://127.0.0.1:'+child.stdout.readline().strip()
        with sync_playwright() as pw:
            rows=[]
            for kind,key,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
                with getattr(pw,kind).launch(executable_path=os.environ[key]) as browser:
                    rows.append(check_first_load(browser,origin,width))
                    rows.append(check(browser,origin,width))
                    rows.append(check_lobby_first_read(browser,origin,width))
            print(json.dumps(rows))
    finally:
        child.terminate();child.wait(8);assert child.returncode==0
