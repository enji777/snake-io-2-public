"""Named room publication, privacy, validation and HUD in a real browser."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app

TITLE='Лёд для новичков ❄️'

def check(browser,origin,width,touch):
    with actor(browser,origin,1280) as (host,host_events),actor(browser,origin,width,touch) as (peer,peer_events):
        def act(locator):
            locator.tap() if touch else locator.click()
        peer_name=peer.locator('#room-name')
        peer_name.fill('<b>Недопустимо</b>')
        act(peer.locator('#submit'))
        expect(peer_name).to_have_attribute('aria-invalid','true')
        expect(peer.locator('#lobby-status')).to_contain_text('Название комнаты')
        assert peer_events==[]
        peer_name.fill('')
        host.locator('#room-nickname').fill('НикХозяина')
        host.locator('#room-name').fill('  '+TITLE+'  ')
        host.locator('#room-access').select_option('open')
        host.locator('#submit').click()
        expect(host.locator('#room-display-name')).to_have_text(TITLE)
        code=host.locator('#room-code').inner_text()
        act(peer.locator('#room-directory summary'))
        row=peer.locator(f'[data-room-code="{code}"]')
        expect(row).to_contain_text(TITLE)
        expect(row).to_contain_text('Хозяин: НикХозяина')
        act(row)
        expect(peer.locator('#room-display-name')).to_have_text(TITLE)
        expect(peer.locator('#room-code')).to_have_text(code)
        assert host_events==['room'] and peer_events==['room']
        return dict(engine=browser.version,width=width,namedCard=True,sameNameInRoom=True,
                    invalidNotSent=True,layoutNoHorizontalScroll=peer.evaluate('innerWidth===document.documentElement.scrollWidth'))

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,width in [('chromium',320),('webkit',1280)]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app() as origin:
                rows.append(check(browser,origin,width,kind=='chromium'))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
