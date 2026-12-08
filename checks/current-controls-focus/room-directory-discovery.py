"""Fresh lobby geometry and real open-room entry, without locator auto-scroll."""
import json, os
from playwright.sync_api import expect, sync_playwright
from run import actor, app

def check(browser,origin,width,height,measure):
    with actor(browser,origin,1280) as (host,host_ops),actor(browser,origin,width,True) as (guest,guest_ops):
        host.locator('#room-nickname').fill('VisibleHost')
        host.locator('#room-name').fill('Ледяной маяк')
        host.locator('#room-access').select_option('open')
        host.locator('#submit').click()
        expect(host.locator('#status')).to_have_text('В сети')
        room=host.locator('#room-code').inner_text()
        guest.set_viewport_size({'width':width,'height':height})
        guest.reload(wait_until='domcontentloaded')
        summary=guest.get_by_text('Список комнат',exact=True)
        initial=summary.evaluate("""e=>{const r=e.getBoundingClientRect();return {
            top:Math.round(r.top),bottom:Math.round(r.bottom),x:r.x+r.width/2,y:r.y+r.height/2,
            height:innerHeight,scrollY,requests:performance.getEntriesByType('resource').filter(
                p=>new URL(p.name).pathname==='/rooms').length, overflow:document.documentElement.scrollWidth>innerWidth};}""")
        assert initial['scrollY']==0 and initial['requests']==0 and not initial['overflow'],initial
        row=dict(engine=browser.version,width=width,height=height,summaryTop=initial['top'],summaryBottom=initial['bottom'])
        if measure:return row
        assert 0<=initial['top'] and initial['bottom']<=height,initial
        assert guest.evaluate("({x,y})=>document.elementFromPoint(x,y).matches('#room-directory summary')",initial)
        # Activate via the real viewport coordinate, not locator auto-scroll.
        with guest.expect_response(lambda r:r.url==origin+'/rooms' and r.status==200):
            guest.touchscreen.tap(initial['x'],initial['y'])
        card=guest.locator(f'[data-room-code="{room}"]')
        expect(card).to_contain_text('Ледяной маяк')
        pos=card.evaluate("e=>{const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2, bottom:r.bottom, scrollY};}")
        assert pos['bottom']<=height and pos['scrollY']==0,pos
        guest.touchscreen.tap(pos['x'],pos['y'])
        expect(guest.locator('#status')).to_have_text('В сети')
        expect(host.locator('#waiting-roster-list li')).to_have_count(2)
        assert host_ops==guest_ops==['room']
        return dict(row,openRoomJoined=True,withoutScrolling=True,fetchOnDemand=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind in os.getenv('QA_ENGINES','chromium,webkit').split(','):
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app('room-directory-fixture.mjs') as origin:
                for width,height in [(320,568),(390,844)]:
                    rows.append(check(browser,origin,width,height,os.getenv('QA_MEASURE')=='1'))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
