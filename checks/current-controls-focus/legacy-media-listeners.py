"""Loopback: legacy media change listeners do not prevent the game from booting."""
import os
from playwright.sync_api import expect, sync_playwright
from run import app

legacy="""() => {
 const original=window.matchMedia.bind(window);
 window.legacyMediaHooks=[];
 window.matchMedia=query=>{
   const media=original(query);
   Object.defineProperty(media,'addEventListener',{value:undefined});
   const register=EventTarget.prototype.addEventListener.bind(media,'change');
   Object.defineProperty(media,'addListener',{value:listener=>{
     legacyMediaHooks.push([query,0]);
     const item=legacyMediaHooks.at(-1);
     register(event=>{item[1]++;listener(event);});
   }});
   return media;
 };
}"""
with sync_playwright() as pw:
    for kind,key in [('chromium','CHROMIUM'),('webkit','QA_WEBKIT')]:
        with getattr(pw,kind).launch(executable_path=os.environ[key]) as browser,app() as origin:
            page=browser.new_page(viewport=dict(width=390,height=844),has_touch=True,is_mobile=True)
            errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
            page.add_init_script('('+legacy+')()')
            page.goto(origin+'/')
            page.wait_for_function('()=>legacyMediaHooks.length===3',timeout=3000)
            assert not errors,errors
            page.locator('#solo').tap()
            expect(page.locator('#status')).to_have_text('В сети')
            expect(page.locator('#game')).to_be_visible()
            expect(page.locator('html')).not_to_have_attribute('data-snake-quiet','')
            page.emulate_media(reduced_motion='reduce')
            expect(page.locator('html')).to_have_attribute('data-snake-quiet','')
            page.set_viewport_size(dict(width=844,height=390))
            page.wait_for_function("""()=>legacyMediaHooks.some(([name,count])=>name==='(orientation: portrait)'&&count>0)""")
            page.emulate_media(reduced_motion='no-preference')
            expect(page.locator('html')).not_to_have_attribute('data-snake-quiet','')
            assert page.evaluate('legacyMediaHooks.length')==3 and not errors,errors
            print(kind,'legacy listeners receive motion preference and orientation; training room opens',flush=True)
