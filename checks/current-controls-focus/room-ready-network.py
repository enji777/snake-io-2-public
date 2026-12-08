"""Ready reflects an accepted room stream after actual browser network interruption."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app,join

def check(browser,root,width):
    with actor(browser,root,1280) as (host,_),actor(browser,root,width) as (peer,events):
        room=join(host,'LinkHost')
        held=[]
        peer.route('**/room/'+room+'/stream',lambda route:held.append(route),times=1)
        peer.locator('[name=nick]').fill('LinkPeer')
        peer.locator('[name=room]').fill(room)
        peer.locator('#submit').click()
        roster=host.locator('#waiting-roster-list li').filter(has_text='LinkPeer')
        link=roster.locator('.waiting-roster-link')
        expect(link).to_have_text('Подключается',timeout=6500)
        expect(peer.locator('#status')).to_have_text('Подключение…')
        assert len(held)==1
        held[0].continue_()
        expect(peer.locator('#status')).to_have_text('В сети',timeout=6500)
        expect(link).to_have_count(0)
        toggle=peer.locator('#room-ready-toggle')
        requests=[]
        peer.on('request',lambda r:requests.append(r.method) if r.url.endswith('/ready') else None)
        expect(toggle).to_be_enabled()
        toggle.press('Enter')
        expect(toggle).to_have_attribute('aria-pressed','true')
        expect(roster.locator('.waiting-roster-ready')).to_have_text('Готов')
        initial=peer.evaluate("sessionStorage.getItem('snake.resume.v1')")
        peer.evaluate("r=>{window.qaControlsExpectedClosedStreams=new Set(['/room/'+r+'/stream']);}",room)
        peer.evaluate("()=>addEventListener('offline',()=>{window.qaOfflineReadyAtEvent={disabled:document.querySelector('#room-ready-toggle').disabled,hidden:document.querySelector('#room-ready-controls').hidden};},{once:true})")
        peer.context.set_offline(True)
        expect(peer.locator('#status')).to_have_text('Устройство без интернета')
        observed=peer.evaluate('window.qaOfflineReadyAtEvent')
        assert observed==dict(disabled=True,hidden=True),observed
        expect(toggle).to_be_disabled(timeout=2500)
        expect(toggle).to_be_hidden()
        peer.keyboard.press('Enter')
        assert requests==['POST'],requests
        expect(roster.locator('.waiting-roster-ready')).to_have_text('Не готов',timeout=6500)
        expect(link).to_have_text('Нет связи')
        peer.context.set_offline(False)
        expect(peer.locator('#status')).to_have_text('В сети',timeout=6500)
        expect(toggle).to_be_visible()
        expect(toggle).to_be_enabled()
        expect(toggle).to_have_attribute('aria-pressed','false')
        expect(link).to_have_count(0)
        assert initial==peer.evaluate("sessionStorage.getItem('snake.resume.v1')")
        toggle.press('Enter')
        expect(roster.locator('.waiting-roster-ready')).to_have_text('Готов')
        assert requests==['POST','POST'] and events==['room']
        return dict(engine=browser.version,width=width,actualNetworkOffline=True,
                    unavailableOffline=True,sameSeat=True,newOptIn=True,
                    waitingConnectionLabelsDiffer=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,width in [('chromium',320),('webkit',768)]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app() as root:
                rows.append(check(browser,root,width))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
