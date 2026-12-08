"""A gate that expires between list load and room entry never replays admission."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import app

def gate(p):
    p.locator('#code').fill('room-list-fixture-code')
    p.get_by_role('button',name='Войти в игру').click()
    expect(p.locator('#lobby')).to_be_visible()

def check(browser,root):
    host=browser.new_context()
    peer=browser.new_context(viewport={'width':320,'height':650})
    try:
        h,p=host.new_page(),peer.new_page()
        for page in [h,p]:
            page.goto(root+'/');gate(page)
        h.locator('[name=nick]').fill('GateHost')
        h.locator('#room-access').select_option('open')
        h.locator('#submit').click()
        expect(h.locator('#lobby')).to_be_hidden()
        room=h.locator('#room-code').inner_text()
        p.locator('#room-directory summary').press('Enter')
        row=p.locator(f'[data-room-code="{room}"]')
        expect(row).to_contain_text('GateHost')
        writes=[];p.on('request',lambda r:writes.append(r.method) if r.url.endswith('/room') else None)
        peer.clear_cookies(name='snake_staging')
        with p.expect_response(lambda r:r.url.endswith('/room') and r.status==401) as denied:
            row.press('Enter')
        assert denied.value.json()=={'error':'staging_access_required'}
        expect(p.locator('#room-directory-status')).to_have_text('Истёк доступ к закрытому тесту. Введи код ещё раз.',timeout=2000)
        expect(row).to_have_count(0)
        recovery=p.locator('#room-directory-access')
        expect(recovery).to_be_focused()
        expect(recovery).to_be_in_viewport()
        expect(p.locator('#lobby-access')).to_be_hidden()
        expect(p.locator('#lobby')).to_be_visible()
        assert writes==['POST']
        recovery.press('Enter')
        expect(p.locator('#code')).to_be_visible()
        gate(p)
        p.locator('#room-directory summary').press('Enter')
        expect(row).to_contain_text('GateHost')
        expect(recovery).to_be_hidden()
        assert writes==['POST']
        row.press('Enter')
        expect(p.locator('#status')).to_have_text('В сети')
        expect(h.locator('#waiting-roster-list li')).to_have_count(2)
        assert writes==['POST','POST']
        return dict(engine=browser.version,staleListRemoved=True,focusOnCodeAction=True,
                    noAutoNavigation=True,listReturnsAfterExplicitGate=True,noReplay=True)
    finally:
        peer.close();host.close()

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind in os.getenv('QA_ENGINES','chromium,webkit').split(','):
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app('room-directory-access-fixture.mjs') as root:
                rows.append(check(browser,root))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
