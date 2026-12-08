"""A native browser offline/online edge must not submit or replay room entry."""
import json, os
from playwright.sync_api import expect, sync_playwright
from run import actor, app

def check(browser,origin,width):
    with actor(browser,origin,1280) as (host,_),actor(browser,origin,width) as (guest,guest_ops):
        guest.add_init_script("""(()=>{const original=window.setInterval;
          window.setInterval=function(fn,ms,...args){
            return ms===8000&&String(fn).includes('refreshDirectory')?0:original.call(this,fn,ms,...args);
          };
        })();""")
        guest.reload(wait_until='domcontentloaded')
        host.locator('#room-nickname').fill('OfflineLobbyHost')
        host.locator('#room-access').select_option('open')
        host.locator('#submit').click()
        expect(host.locator('#status')).to_have_text('В сети')
        room=host.locator('#room-code').inner_text()
        guest.locator('#room-directory summary').press('Enter')
        card=guest.locator(f'[data-room-code="{room}"]')
        expect(card).to_contain_text('OfflineLobbyHost')
        card.focus()
        guest.context.set_offline(True)
        status=guest.locator('#room-directory-status')
        expect(status).to_have_text('Нет связи. Список обновится автоматически после подключения.',timeout=1700)
        expect(card).to_have_attribute('aria-disabled','true')
        guest.keyboard.press('Enter')
        expect(card).to_be_focused()
        assert guest_ops==[]
        with guest.expect_response(lambda r:r.url==origin+'/rooms' and r.status==200,timeout=3000):
            guest.context.set_offline(False)
        expect(card).to_be_enabled()
        expect(card).to_be_focused()
        assert guest_ops==[]
        guest.keyboard.press('Enter')
        expect(guest.locator('#status')).to_have_text('В сети')
        expect(host.locator('#waiting-roster-list li')).to_have_count(2)
        assert guest_ops==['room']
        return dict(engine=browser.version,width=width,nativeOffline=True,retainedFocus=True,automaticRead=True,explicitJoin=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,width in [('chromium',320),('webkit',390)]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app('room-directory-fixture.mjs') as origin:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
