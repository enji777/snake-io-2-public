"""Full waiting room at 320px with long names and explicit start."""
from contextlib import ExitStack
import json
import os
from playwright.sync_api import expect,sync_playwright
from run import actor,app,join

def check(browser,origin):
    names=['Ш'*16+str(i)+'Щ' for i in range(8)]
    with ExitStack() as stack:
        host,_=stack.enter_context(actor(browser,origin,320,touch=True))
        room=join(host,names[0],touch=True)
        for i in range(1,8):
            peer,_=stack.enter_context(actor(browser,origin,780))
            join(peer,names[i],friend=room)
        roster=host.locator('#waiting-roster')
        expect(roster.locator('#waiting-roster-title')).to_have_text('В комнате: 8')
        expect(roster.locator('.waiting-roster-name')).to_have_text(names)
        host.set_viewport_size({'width':320,'height':480})
        metrics=roster.evaluate("""el=>({
            noPageOverflow:document.documentElement.scrollWidth<=innerWidth,
            names:[...el.querySelectorAll('.waiting-roster-name')].map(e=>({
                name:e.textContent, fits:e.scrollWidth<=e.clientWidth,
                lines:Math.round(e.getBoundingClientRect().height/parseFloat(getComputedStyle(e).lineHeight))
            }))
        })""")
        assert metrics['noPageOverflow'] and all(row['fits'] for row in metrics['names']),metrics
        assert any(row['lines']>1 for row in metrics['names']),metrics
        start=host.locator('#round-start')
        start.focus()
        assert start.evaluate("""el=>{const b=el.getBoundingClientRect(),box=el.closest('.notice').getBoundingClientRect();
            const x=b.left+b.width/2,y=b.top+b.height/2;
            return y>=box.top&&y<=box.bottom&&document.elementFromPoint(x,y)===el;
        }""")
        start.press('Enter')
        host.wait_for_function('()=>qaControls.frame?.phase==="active"')
        assert host.evaluate('qaControls.frame.playersCount')==8
        expect(roster).to_be_hidden()
        return dict(engine=browser.version,width=320,height=480,fullReadableNames=8,
                    keyboardStartReached=True,playersInMatch=8,noHorizontalOverflow=True)

if __name__=='__main__':
    rows=[]
    with sync_playwright() as pw:
        for kind in os.getenv('QA_ENGINES','chromium,webkit').split(','):
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app() as origin:
                rows.append(check(browser,origin))
    print(json.dumps(rows,ensure_ascii=False),flush=True)
