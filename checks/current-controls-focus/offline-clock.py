"""Loopback dual-client clock; emulate OS offline hint while snapshots still arrive."""
import json
import os
import re
from playwright.sync_api import expect,sync_playwright
from run import actor,app,frame,join,safe_heading

def check(browser,origin,width):
    with actor(browser,origin,width) as (first,events),actor(browser,origin,1280) as (peer,peer_events):
        room=join(first,'ClockWaiting')
        join(peer,'PeerClockStillRuns',friend=room)
        first.locator('#round-start').click()
        for p in (first,peer):
            p.wait_for_function('()=>qaControls.frame?.phase==="active"')
            safe_heading(p)
        clock=first.locator('#round-clock');goal=first.locator('#round-goal')
        expect(clock).to_have_text(re.compile(r'^\d+:\d\d$'))
        start=frame(peer)['tick'];old=frame(first)['tick']
        first.evaluate("""()=>{Object.defineProperty(navigator,'onLine',{configurable:true,value:false});
          dispatchEvent(new Event('offline'));}""")
        expect(first.locator('#status')).to_have_text('Устройство без интернета')
        expect(clock).to_have_text('—',timeout=650)
        expect(clock).to_have_attribute('aria-label','Время недоступно без связи')
        expect(goal).to_have_text('Раунд не на паузе. Время недоступно без связи.')
        peer.wait_for_function('s=>qaControls.frame.phase==="active"&&qaControls.frame.tick>s+6',arg=start)
        first.wait_for_function('s=>qaControls.frame.phase==="active"&&qaControls.frame.tick>s+6',arg=old)
        expect(clock).to_have_text('—')
        immediate=first.evaluate("""()=>{delete navigator.onLine;dispatchEvent(new Event('online'));
          return {clock:document.querySelector('#round-clock').textContent,status:document.querySelector('#status').textContent};}""")
        assert immediate=={'clock':'—','status':'Проверяю связь…'},immediate
        expect(first.locator('#status')).to_have_text('В сети')
        expect(clock).to_have_text(re.compile(r'^\d+:\d\d$'))
        expect(clock).to_have_attribute('aria-label','Оставшееся время')
        expect(first.locator('#room-code')).to_have_text(room)
        assert events==['room','start-round'] and peer_events==['room']
        return {'engine':browser.version,'view':width,'offlineHintInjected':True,'bufferedFramesDoNotRestoreClock':True,
                'sameRoom':True,'restoredOnlyOnFreshSnapshot':True,'peerTimerAdvanced':True}

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,width in [('chromium',320),('webkit',768)]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app() as origin:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
