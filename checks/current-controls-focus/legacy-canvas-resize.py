"""Loopback only: canvas startup and resize without ResizeObserver."""
import json
import os
from playwright.sync_api import expect, sync_playwright
from run import accepted, actor, app, join, safe_heading

DISABLE_OBSERVER = "Object.defineProperty(window,'ResizeObserver',{value:undefined,configurable:true});"

def check(browser,origin,width,next_width):
    with actor(browser,origin,width,init_script=DISABLE_OBSERVER) as (page,events):
        assert page.evaluate("typeof ResizeObserver==='undefined'")
        room=join(page,'CanvasFallback','training')
        board=page.locator('#board')
        before=board.evaluate('node=>({width:node.width,height:node.height})')
        assert before['height']!=150 and before['width']!=300
        page.locator('#round-start').click()
        page.wait_for_function('()=>qaControls.frame?.phase==="active"&&qaControls.frame.self?.alive')
        safe_heading(page)
        page.set_viewport_size({'width':next_width,'height':650})
        page.wait_for_function('before=>document.getElementById("board").width!==before',arg=before['width'])
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")
        expect(page.locator('#room-code')).to_have_text(room)
        board.focus()
        accepted(page,lambda:page.keyboard.press('ArrowDown'),False)
        assert events==['room','start-round'],events
    return {'version':browser.version,'widths':[width,next_width],'joined':True,'resized':True,'steered':True}

if __name__=='__main__':
    with sync_playwright() as pw,app() as origin:
        for engine,env,a,b in [('chromium','CHROMIUM',320,760),('webkit','QA_WEBKIT',390,812)]:
            config={'executable_path':os.environ[env]} if os.getenv(env) else {}
            with getattr(pw,engine).launch(**config) as browser:
                print(json.dumps(check(browser,origin,a,b)),flush=True)
