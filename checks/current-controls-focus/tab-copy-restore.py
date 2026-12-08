"""Loopback guest flow with real same-origin opener session-storage copying."""
import json, os
from playwright.sync_api import expect, sync_playwright
from run import accepted, actor, app, join

def run(browser,origin,baseline):
    with actor(browser,origin,1280) as (original,ops):
        room=join(original,'DesktopTabQA','sandbox')
        seat=original.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1'))")
        assert seat['room']==room
        fresh=original.context.new_page()
        fresh.goto(origin,wait_until='domcontentloaded')
        expect(fresh.locator('#lobby')).to_be_visible()
        assert fresh.evaluate("sessionStorage.getItem('snake.resume.v1')")==None
        fresh.close()
        original.context.add_init_script("window.qaCopiedSeatAtLoad=sessionStorage.getItem('snake.resume.v1')")
        if baseline:
            original.evaluate("room=>window.qaControlsExpectedClosedStreams=new Set(['/room/'+room+'/stream'])",room)
        with original.expect_popup() as opened:
            original.evaluate("window.open('/', '_blank')")
        duplicate=opened.value
        duplicate.wait_for_load_state('domcontentloaded')
        assert duplicate.evaluate('JSON.parse(window.qaCopiedSeatAtLoad)')==seat
        if baseline:
            expect(duplicate.locator('#status')).to_have_text('В сети')
            expect(original.locator('#status')).not_to_have_text('В сети',timeout=6500)
            assert duplicate.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1'))")==seat
            duplicate.close()
            return {'copiedSeatMovedToSecondTab':True,'freshTabStayedAtLobby':True}
        expect(duplicate.locator('#lobby-status')).to_have_text('Этот матч уже открыт в другой вкладке. Продолжи игру там.')
        expect(duplicate.locator('#lobby')).to_be_visible()
        expect(original.locator('#status')).to_have_text('В сети')
        assert duplicate.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1'))")==seat
        expect(duplicate.locator('#submit')).to_be_enabled()
        tick=original.evaluate('qaControls.frame.tick')
        original.wait_for_function('t=>qaControls.frame?.tick>t',arg=tick)
        duplicate.close()
        original.bring_to_front()
        original.locator('#board').focus()
        accepted(original,lambda:original.keyboard.down('ArrowDown'),False)
        original.keyboard.up('ArrowDown')
        original.evaluate('window.qaControlsClosing=true')
        original.reload(wait_until='domcontentloaded')
        expect(original.locator('#status')).to_have_text('В сети',timeout=6500)
        assert original.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1'))")==seat
        assert ops==['room','resume'],ops
        return {'freshTabStayedAtLobby':True,'copiedTabDidNotMoveSeat':True,'sameTabReloadRestoredSeat':True,'originalInputAcknowledged':True}

if __name__=='__main__':
    with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app() as origin:
        print(json.dumps(run(browser,origin,os.getenv('QA_BASELINE')=='1')),flush=True)
