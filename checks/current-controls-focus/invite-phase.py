"""One real timed room; an invitation cannot join active play but works after its final."""
import json
import os
from playwright.sync_api import sync_playwright,expect
from run import actor,app,join,safe_heading

def check(browser,origin,width,touch):
    with actor(browser,origin,width,touch=touch) as (host,events),actor(browser,origin,1280) as (friend,requests):
        host.set_viewport_size({'width':width,'height':480 if touch else 650})
        room=join(host,'InvitePhaseHost',touch=touch)
        host.evaluate("""()=>Object.defineProperty(navigator,'clipboard',{value:{
          writeText:()=>Promise.reject(new Error('clipboard unavailable in fixture'))
        }})""")
        open_invite=host.locator('#share');start=host.locator('#round-start')
        open_invite.tap() if touch else open_invite.click()
        help_text=host.locator('#invite-fallback-help')
        expect(help_text).to_have_text('Скопируй ссылку вручную и отправь её другу.')
        link=host.locator('#invite-link').input_value()
        assert link==origin+'/?room='+room
        # Close to reach Start on the short touch layout, then reopen.
        host.keyboard.press('Escape')
        start.tap() if touch else start.click()
        host.wait_for_function('()=>qaControls.frame?.phase==="active"')
        safe_heading(host)
        open_invite.tap() if touch else open_invite.click()
        expect(help_text).to_contain_text('после раунда')
        expect(host.locator('#invite-link')).to_have_value(link)
        friend.goto(link,wait_until='domcontentloaded')
        expect(friend.locator('#friend-code')).to_have_value(room)
        assert not requests
        with friend.expect_response(lambda r:r.url==origin+'/room' and r.request.method=='POST') as early:
            friend.locator('#submit').click()
        assert early.value.status==409 and early.value.json()['error']=='round_in_progress'
        expect(friend.locator('#lobby-status')).to_have_text('Раунд уже идёт. Войди после его окончания.')
        expect(friend.locator('#game')).to_be_hidden()
        expect(friend.locator('#friend-code')).to_have_value(room)
        host.wait_for_function('()=>qaControls.frame?.phase==="finished"',timeout=21000)
        expect(help_text).to_have_text('Скопируй ссылку вручную и отправь её другу.')
        expect(host.locator('#invite-link')).to_have_value(link)
        assert requests==['room']
        with friend.expect_response(lambda r:r.url==origin+'/room' and r.request.method=='POST') as later:
            friend.locator('#submit').click()
        assert later.value.status==201
        expect(friend.locator('#room-code')).to_have_text(room)
        assert events==['room','start-round'] and requests==['room','room']
        return {'engine':browser.version,'view':width,'sameLink':True,'refusedWhileActive':True,
                'sameInviteAcceptedAfterFinal':True,'noAutomaticJoin':True}

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,width in [('chromium',320),('webkit',768)]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app() as origin:
                rows.append(check(browser,origin,width,kind=='chromium'))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
