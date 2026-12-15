"""Loopback named-room layout, touch viewports and enlarged root text."""
import os,json,subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
ROOT=str(Path(__file__).resolve().parents[2])
NODE="""import {makePublicBeta} from './deploy/public-beta.mjs';const s=makePublicBeta({secure:false});s.listen(0,'127.0.0.1',()=>console.log(s.address().port));process.once('SIGTERM',()=>void s.stop());"""
a=subprocess.Popen(['node','--input-type=module','-e',NODE],cwd=ROOT,text=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
url='http://127.0.0.1:'+a.stdout.readline().strip()
try:
 with sync_playwright() as pw:
  for name,path in [('chromium',os.environ['CHROMIUM']),('webkit',os.environ['QA_WEBKIT'])]:
   with getattr(pw,name).launch(executable_path=path) as browser:
    for w,h,font in [(320,568,100),(390,844,100),(568,320,100),(320,568,200),(568,320,200)]:
     cx=browser.new_context(viewport={'width':w,'height':h},has_touch=True,is_mobile=True)
     cx.route('**/*',lambda route:route.continue_() if route.request.url.startswith(url+'/') else route.abort())
     p=cx.new_page();p.goto(url)
     field=p.locator('#room-mode')
     if not field.is_visible():p.locator('#arcade-room-jump').click()
     field.select_option('sandbox');p.locator('#room-access').select_option('password')
     p.locator('#room-name').fill('Ледяная арена с длинным именем')
     p.locator('#room-password').fill('guest-synthetic-code');p.locator('#submit').click()
     expect(p.locator('#status')).to_have_text('В сети')
     if font!=100:p.evaluate("document.documentElement.style.fontSize='200%'")
     p.wait_for_timeout(120)
     d=p.evaluate("""()=>{const r=s=>{const e=document.querySelector(s),b=e.getBoundingClientRect();return [Math.round(b.left),Math.round(b.top),Math.round(b.right),Math.round(b.bottom)]}; return {view:[innerWidth,innerHeight],scroll:[document.documentElement.scrollWidth,document.documentElement.scrollHeight],title:r('#room-display-name'),tag:r('#sandbox-directory-status'),boost:r('#boost'),share:r('#share'),board:r('#board')}}""")
     assert d['scroll'][0]<=w+1 and d['view'][0]==w,(name,w,h,font,d)
     assert d['title'][2]-d['title'][0]>=100,(name,w,h,font,d)
     assert d['share'][3]-d['share'][1]>=44 and d['boost'][3]-d['boost'][1]>=56,d
     if w<h:assert d['boost'][3]<=h,d
     else:
      p.locator('#boost').scroll_into_view_if_needed()
      assert p.locator('#boost').evaluate('el=>el.getBoundingClientRect().bottom<=innerHeight+1')
     print(json.dumps([name,w,h,font,d]),flush=True)
     cx.close()
finally:
 a.terminate();a.wait(7)
