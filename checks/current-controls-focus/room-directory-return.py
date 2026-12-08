"""Returning to an already-open directory updates it without waiting for polling."""
import json, os
from playwright.sync_api import expect, sync_playwright
from run import actor, app

def check(browser,origin):
    with actor(browser,origin,1280) as (host,host_ops),actor(browser,origin,390) as (guest,guest_ops):
        guest.add_init_script("""(()=>{const original=window.setInterval;
          window.setInterval=function(fn,ms,...args){
            return ms===8000&&String(fn).includes('refreshDirectory')?0:original.call(this,fn,ms,...args);
          };
        })();""")
        guest.reload(wait_until='domcontentloaded')
        host_reads=[]
        host.on('request',lambda r: host_reads.append(1) if r.url==origin+'/rooms' else None)
        host.locator('#room-nickname').fill('ReturnHost')
        host.locator('#room-mode').select_option('sandbox')
        host.locator('#room-access').select_option('open')
        host.locator('#submit').click()
        expect(host.locator('#status')).to_have_text('В сети')
        room=host.locator('#room-code').inner_text()
        guest.locator('#room-directory summary').press('Enter')
        card=guest.locator(f'[data-room-code="{room}"]')
        expect(card).to_contain_text('ReturnHost')
        card.press('Enter')
        expect(guest.locator('#status')).to_have_text('В сети')
        for page in [host,guest]:
            page.evaluate("r=>{window.qaControlsExpectedClosedStreams=new Set(['/room/'+r+'/stream']);}",room)
        host.locator('#leave').click()
        expect(host.locator('#lobby')).to_be_visible()
        expect(guest.locator('#status')).to_have_text('В сети')
        # Polling is deliberately parked from page boot. Neither a manual
        # refresh nor a directory toggle may account for the response.
        guest.locator('#leave').press('Enter')
        expect(guest.locator('#lobby')).to_be_visible()
        expect(card).to_have_count(0,timeout=1700)
        expect(guest.locator('#refresh-room-directory')).to_be_focused()
        expect(guest.locator('#room-directory-status')).to_contain_text('Пока нет комнат')
        assert guest.evaluate("document.getElementById('room-directory').open")
        assert guest_ops==host_ops==['room','leave'] and host_reads==[]
        return dict(engine=browser.version,immediateRefresh=True,staleRoomRemoved=True,focusOnRefresh=True,noAdmissionReplay=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind in os.getenv('QA_ENGINES','chromium,webkit').split(','):
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app('room-directory-fixture.mjs') as origin:
                rows.append(check(browser,origin))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
