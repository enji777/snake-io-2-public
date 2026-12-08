"""Loopback dual-client proof that an online hint alone cannot enable boost."""
import json
import os
from playwright.sync_api import expect,sync_playwright
from run import accepted,actor,app,frame,join,safe_heading

def check(browser,origin,width):
    with actor(browser,origin,width) as (first,events),actor(browser,origin,1280) as (peer,peer_events):
        room=join(first,'HoldBoostNetwork')
        join(peer,'PeerKeepsPlaying',friend=room)
        first.locator('#round-start').click()
        for p in (first,peer):
            p.wait_for_function('()=>qaControls.frame?.phase==="active"&&qaControls.frame.self?.alive')
            safe_heading(p)
        first.bring_to_front();first.locator('#board').focus()
        down=accepted(first,lambda:first.keyboard.down('Space'),True)
        start=frame(peer)['tick']
        before=frame(first)['tick']
        held=first.evaluate("""()=>{Object.defineProperty(navigator,'onLine',{configurable:true,value:false});
          dispatchEvent(new Event('offline'));
          const b=document.querySelector('#boost');
          return {disabled:b.disabled,pressed:b.getAttribute('aria-pressed')};}""")
        assert held=={'disabled':True,'pressed':'false'},held
        first.wait_for_function('seq=>qaControls.frame.self.ack>seq&&!qaControls.frame.self.boost',arg=down['seq'])
        first.wait_for_function('t=>qaControls.frame.tick>t+4',arg=before)
        expect(first.locator('#boost')).to_be_disabled()
        first.keyboard.up('Space')
        immediate=first.evaluate("""()=>{delete navigator.onLine;dispatchEvent(new Event('online'));
          const b=document.querySelector('#boost'),c=document.querySelector('#board');
          // Deliberately dispatch during the same event-loop turn, before a fresh server frame can arrive.
          c.dispatchEvent(new KeyboardEvent('keydown',{code:'Space',bubbles:true}));
          return {disabled:b.disabled,pressed:b.getAttribute('aria-pressed')};}""")
        assert immediate=={'disabled':True,'pressed':'false'},immediate
        expect(first.locator('#boost')).to_be_enabled()
        accepted(first,lambda:first.keyboard.down('Space'),True)
        accepted(first,lambda:first.keyboard.up('Space'),False)
        peer.wait_for_function('t=>qaControls.frame.phase==="active"&&qaControls.frame.tick>t+5',arg=start)
        expect(first.locator('#room-code')).to_have_text(room)
        assert events==['room','start-round'] and peer_events==['room']
        return {'engine':browser.version,'view':width,'releasedHeldBoost':True,'updatesWhileOfflineNoInput':True,
                'onlineSignalAloneNoBoost':True,'freshSnapshotRestoredInput':True,'sameRoom':True,'peerContinued':True}

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,width in [('chromium',320),('webkit',768)]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app() as origin:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
