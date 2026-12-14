import os
from playwright.sync_api import expect,sync_playwright
from run import actor,app,join
with sync_playwright() as pw:
 for kind,key in [('chromium','CHROMIUM'),('webkit','QA_WEBKIT')]:
  with getattr(pw,kind).launch(executable_path=os.environ[key]) as browser,app('public-short-lobby-fixture.mjs') as origin:
   for width,height in [(320,720),(390,780),(390,844),(430,932)]:
    with actor(browser,origin,width,True) as (page,orders):
     page.set_viewport_size(dict(width=width,height=height))
     page.locator('#room-name').fill('Арена')
     page.evaluate('scrollTo(0,document.documentElement.scrollHeight)')
     before=page.evaluate('scrollY')
     assert before>100
     join(page,'Телефон',touch=True)
     expect(page.locator('#game')).to_be_visible()
     page.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
     rects=page.evaluate("""()=>{const out={scroll:scrollY,height:innerHeight};
       for(const selector of ['.game-top','#round-bar','#board','#boost']){
         const r=document.querySelector(selector).getBoundingClientRect();
         out[selector]=[r.top,r.bottom,Math.round(r.height*100)/100];
       }return out;}""")
     wanted=height*.59-(8 if width>=360 and height>=820 else 24)
     assert abs(rects['#board'][2]-wanted)<.1,(rects,wanted)
     assert rects['.game-top'][0]>=0 and rects['#boost'][1]<=height and rects['#boost'][2]>=56,rects
     assert page.evaluate('document.documentElement.scrollWidth===innerWidth')
     print(kind,width,height,rects['#board'][2],rects['#boost'][1],flush=True)
     if height==844:
      page.locator('#round-start').tap()
      page.wait_for_function("()=>qaControls.frame?.phase==='active'")
      board=page.locator('#board').bounding_box();boost=page.locator('#boost').bounding_box()
      assert abs(board['height']-wanted)<.1 and boost['y']+boost['height']<=height,(board,boost)
      print(kind,'844 active',board['height'],boost['y']+boost['height'],flush=True)
