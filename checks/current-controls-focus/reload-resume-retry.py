"""Loopback: an explicit retry can recover a match without reloading the lobby."""
import json, os
from playwright.sync_api import expect, sync_playwright
from run import accepted, actor, app, join

def check(browser,origin,width,terminal=False):
    with actor(browser,origin,width) as (page,events):
        room=join(page,'RetryRoomQA','sandbox')
        seat=page.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1'))")
        assert room==seat['room']
        path=origin+'/room/'+room+'/resume'
        requests=[]
        def fixture(route):
            requests.append(1)
            if len(requests)==1:route.fulfill(status=200,json=seat)
            elif terminal:route.fulfill(status=404,json={'error':'room_not_found'})
            else:
                # Duplicate the UI activation in the same click turn below
                # while this request is outstanding; it must not be replayed.
                route.fulfill(status=503,json={'error':'temporarily_unavailable'})
        page.route(path,fixture)
        page.add_init_script('window.retryTestPageIdentity=crypto.randomUUID()')
        page.reload(wait_until='domcontentloaded')
        retry=page.locator('#lobby-resume-retry')
        expect(retry).to_be_visible()
        assert len(requests)==1 and events==['room','resume'],events
        identity=page.evaluate('retryTestPageIdentity')
        retry.focus()
        page.evaluate("()=>{const b=document.getElementById('lobby-resume-retry');b.click();b.click();}")
        if terminal:
            expect(retry).to_be_hidden()
            expect(page.locator('#submit')).to_be_focused()
            assert page.evaluate("sessionStorage.getItem('snake.resume.v1')")==None
            assert len(requests)==2 and events==['room','resume','resume']
            return {'width':width,'expiredLocatorCleared':True,'focusOnNewMatch':True}
        expect(retry).to_be_visible()
        expect(retry).to_be_focused()
        expect(retry).not_to_have_attribute('aria-disabled','true')
        assert len(requests)==2 and events==['room','resume','resume'],events
        assert page.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1'))")==seat
        page.unroute(path)
        retry.press('Enter')
        expect(page.locator('#status')).to_have_text('В сети',timeout=6500)
        expect(page.locator('#room-code')).to_have_text(room)
        expect(page.locator('#board')).to_be_focused()
        assert page.evaluate('retryTestPageIdentity')==identity
        assert page.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1'))")==seat
        accepted(page,lambda:page.keyboard.press('ArrowDown'),False)
        assert events==['room','resume','resume','resume'],events
        return {'width':width,'stayedOnPage':True,'duplicateActivationIgnored':True,
          'focusSurvivesFailedRetry':True,'sameSeatRecovered':True,'serverAcknowledgedInput':True}

if __name__=='__main__':
    with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM')) as browser,app() as origin:
        print(json.dumps([check(browser,origin,390),check(browser,origin,1280,terminal=True)]),flush=True)
