"""Loopback: an unsent board-space touch direction cannot cross an orientation boundary."""
import json,os,math
from playwright.sync_api import expect,sync_playwright
from run import accepted,actor,app,join,center,press_record

def check(browser,origin):
    with actor(browser,origin,390,True,init_script="""(() => {
      document.addEventListener('pointerdown', e=>{
        if(e.isTrusted&&e.pointerType==='touch'&&e.target.id==='board')window.oldTouch=e.pointerId;
      },true);
    })();""") as (p,events),actor(browser,origin,1280) as (peer,_):
        p.set_default_timeout(7000)
        room=join(p,'TurnWhileRotating',touch=True)
        join(peer,'Peer',friend=room)
        expect(p.locator('#round-start-roster-note')).to_have_text('Подключены: 2 из 2.')
        p.locator('#round-start').tap()
        p.wait_for_function('()=>qaControls.frame?.phase==="active"&&qaControls.frame.self?.alive',timeout=6500)
        board=p.locator('#board');board.scroll_into_view_if_needed()
        cdp=p.context.new_cdp_session(p)
        cdp.send('Emulation.setTouchEmulationEnabled',{'enabled':True,'maxTouchPoints':2})
        def send(kind,points):cdp.send('Input.dispatchTouchEvent',{'type':kind,'touchPoints':points})
        initial=accepted(p,lambda:send('touchStart',[{**center(board,.23,.22),'id':11}]),False)
        assert p.evaluate('Number.isInteger(window.oldTouch)')
        inputs=[]
        p.on('request',lambda r:inputs.append(c) if (c:=press_record(r)) else None)
        # Both event handlers run in the same task. The first updates a
        # valid queued turn; only after the rotation can that turn be sent.
        board.evaluate("""node=>{
          const r=node.getBoundingClientRect();
          node.dispatchEvent(new PointerEvent('pointermove',{pointerId:window.oldTouch,pointerType:'touch',
            bubbles:true,buttons:1,clientX:r.left+.82*r.width,clientY:r.top+.76*r.height}));
          Object.defineProperty(screen.orientation,'angle',{configurable:true,value:180});
          screen.orientation.dispatchEvent(new Event('change'));
        }""")
        p.wait_for_timeout(175)
        assert not inputs,({'initial':initial,'retired':inputs})
        send('touchEnd',[])
        p.set_viewport_size({'width':650,'height':350})
        board.scroll_into_view_if_needed()
        new=accepted(p,lambda:send('touchStart',[{**center(board,.82,.76),'id':12}]),False)
        send('touchEnd',[])
        assert new['seq']>initial['seq']
        assert math.isfinite(new['angle']) and events==['room','start-round']
        return dict(engine=browser.browser_type.name,stalePendingTurnDropped=True,newTouchAcknowledged=True,
                    resizedAtSameSeat=True)

if __name__=='__main__':
    with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app() as origin:
        print(json.dumps(check(browser,origin)),flush=True)
