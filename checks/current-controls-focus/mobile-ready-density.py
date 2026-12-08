"""Loopback mobile emulation: eight long names must not crowd the ready controls."""
from contextlib import ExitStack
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app,join

def check(browser,root):
    names=['Ш'*16+str(i)+'Щ' for i in range(8)]
    with ExitStack() as stack:
        host,_=stack.enter_context(actor(browser,root,320,touch=True))
        host.set_viewport_size({'width':320,'height':480})
        room=join(host,names[0],touch=True)
        for i in range(1,8):
            peer,_=stack.enter_context(actor(browser,root,780))
            join(peer,names[i],friend=room)
            ready=peer.locator('#room-ready-toggle')
            ready.press('Enter')
            expect(ready).to_have_attribute('aria-pressed','true')
        status=host.locator('#room-ready-status')
        roster=host.locator('#waiting-roster')
        expect(roster.locator('.waiting-roster-name')).to_have_text(names)
        marks=roster.locator('.waiting-roster-ready')
        expect(marks).to_have_text(['Не готов']+['Готов']*7)
        facts=status.evaluate("""e=>{
          const box=e.closest('.notice'),style=getComputedStyle(e),r=e.getBoundingClientRect();
          return {text:e.textContent,height:Math.round(r.height),lineHeight:parseFloat(style.lineHeight),
            panelVisible:box.clientHeight,panelContent:box.scrollHeight,panelWidth:box.clientWidth,
            noPageOverflow:document.documentElement.scrollWidth<=innerWidth};
        }""")
        assert facts['noPageOverflow']
        if os.getenv('QA_BASELINE')=='1':
            assert facts['height']>=5*facts['lineHeight']
        else:
            assert facts['text']=='Готовы: 7 из 8' and facts['height']<=facts['lineHeight']+1
            start=host.locator('#round-start')
            start.focus()
            assert start.evaluate('''el=>{const r=el.getBoundingClientRect();
              return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===el;
            }''')
            start.press('Enter')
            host.wait_for_function('()=>qaControls.frame?.phase==="active"')
            facts['keyboardStartWorked']=True
        return facts

if __name__=='__main__':
    with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app() as root:
        print(json.dumps(check(browser,root),ensure_ascii=False),flush=True)
