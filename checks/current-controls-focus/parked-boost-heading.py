"""Loopback: background cancellation must release boost without carrying an unsent turn."""
import json,math,os
from playwright.sync_api import expect,sync_playwright
from run import accepted,actor,app,join,press_record

def delta(a,b):
    return abs(math.atan2(math.sin(a-b),math.cos(a-b)))

def check(browser,origin,width):
    with actor(browser,origin,width) as (p,_),actor(browser,origin,1280) as (peer,_):
        code=join(p,'BoostOwner')
        join(peer,'Peer',friend=code)
        expect(p.locator('#round-start-roster-note')).to_have_text('Подключены: 2 из 2.')
        with p.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/start-round')) as reply:
            p.locator('#round-start').click()
        assert reply.value.ok,(reply.value.status,reply.value.text())
        board=p.locator('#board')
        p.wait_for_function('()=>qaControls.frame?.phase==="active"&&qaControls.frame.self?.alive',timeout=6500)
        board.focus()
        heading=accepted(p,lambda:p.keyboard.press('ArrowDown'),False,lambda c:delta(c['angle'],math.pi/2)<.01)
        assert delta(heading['angle'],math.pi/2)<.01
        start=accepted(p,lambda:p.keyboard.down('Space'),True)
        commands=[]
        p.on('request',lambda r:commands.append(c) if (c:=press_record(r)) else None)
        with p.expect_response(lambda r:r.ok and (c:=press_record(r.request)) and not c['boost'],timeout=4500) as released:
            p.evaluate("""() => {
              const board=document.getElementById('board');
              board.dispatchEvent(new KeyboardEvent('keydown',{code:'ArrowLeft',bubbles:true,cancelable:true}));
              Object.defineProperty(document,'hidden',{value:true,configurable:true});
              document.dispatchEvent(new Event('visibilitychange'));
            }""")
        release=press_record(released.value.request)
        assert delta(release['angle'],start['angle'])<.01,(start,release,commands)
        assert all(delta(c["angle"],math.pi)>=.01 for c in commands),commands
        p.wait_for_function('seq=>qaControls.frame.self.ack>=seq&&!qaControls.frame.self.boost',arg=release['seq'])
        p.evaluate("delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))")
        p.keyboard.up('Space')
        board.focus()
        fresh=accepted(p,lambda:p.keyboard.press('ArrowLeft'),False,lambda c:delta(c['angle'],math.pi)<.01)
        assert fresh['seq']>release['seq']
        # No boost was held: a fresh press in the discarded direction must
        # not be suppressed as though the unseen pre-park command was sent.
        before=len(commands)
        p.evaluate("""() => {
          document.getElementById('board').dispatchEvent(new KeyboardEvent('keydown',{code:'ArrowUp',bubbles:true,cancelable:true}));
          Object.defineProperty(document,'hidden',{value:true,configurable:true});
          document.dispatchEvent(new Event('visibilitychange'));
        }""")
        p.wait_for_timeout(145)
        assert len(commands)==before,commands
        p.evaluate("delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))")
        board.focus()
        next_cmd=accepted(p,lambda:p.keyboard.press('ArrowUp'),False,lambda c:delta(c['angle'],-math.pi/2)<.01)
        assert next_cmd['seq']>fresh['seq']
        return dict(engine=browser.browser_type.name,width=width,boostReleased=True,unsentTurnDropped=True,sameTurnAcceptedAfterReturn=True,sameTurnWithoutBoostAccepted=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        for engine,env,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
            config={'executable_path':os.environ[env]}
            with getattr(pw,engine).launch(**config) as browser,app() as origin:
                print(json.dumps(check(browser,origin,width)),flush=True)
