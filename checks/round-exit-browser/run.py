"""Two real local Quick clients: queued cancel, in-round stay and explicit leave."""
import os,re,subprocess,sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright,expect
mode=os.environ.get('SNAKE_QA_ENGINE','chromium')
with subprocess.Popen(['node','--input-type=module','-e',"""
 import {makeUnifiedServer} from './server.mjs';
 const app=makeUnifiedServer({dbPath:':memory:',roundOptions:{seconds:18,countdown:2.6}});
 app.listen(0,'127.0.0.1',()=>console.log(app.address().port));
 process.once('SIGTERM',()=>void app.stop());
"""],cwd=sys.argv[1],stdout=subprocess.PIPE,text=True) as server:
 try:
  origin='http://127.0.0.1:'+str(int(server.stdout.readline()))
  with sync_playwright() as pw:
   browser=getattr(pw,mode).launch(executable_path=os.environ['SNAKE_QA_BROWSER'],**(
    {'args':['--no-sandbox','--no-proxy-server','--disable-dev-shm-usage']} if mode=='chromium' else {}))
   open_pages=[];errs=[]
   for w,h in [(390,844),(1280,800)]:
    ctx=browser.new_context(viewport=dict(width=w,height=h),has_touch=w<500,service_workers='block')
    ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
    p=ctx.new_page();p.on('pageerror',lambda e:errs.append(str(e)))
    p.goto(origin+'/',wait_until='domcontentloaded');open_pages.append((ctx,p))
   (_,a),(_,b)=open_pages
   departed=[]
   a.on('request',lambda r:departed.append(urlparse(r.url).path) if r.method=='POST' and r.url.endswith('/leave') else None)
   leave=a.locator('#leave');modal=a.locator('#leave-confirm')
   def quick(page):
    with page.expect_response(lambda r:r.url==origin+'/room' and r.request.method=='POST') as admitted:
     page.locator('#quick').click()
    assert admitted.value.status==201
    return admitted.value.json()['room']
   def permitted_leave():
    return a.expect_response(lambda r:r.url.endswith('/leave') and r.request.method=='POST')
   solo=quick(a)
   expect(leave).to_have_text('Отменить поиск')
   with permitted_leave() as yes:leave.click()
   assert yes.value.ok and not modal.is_visible()
   expect(a.locator('#lobby')).to_be_visible()
   room=quick(a)
   assert quick(b)==room and room!=solo
   expect(a.locator('#overlay-text')).to_have_text(re.compile(r'^Старт через '))
   expect(a.locator('#boost')).to_be_disabled()
   leave.click()
   expect(modal).to_be_visible()
   for page in [a,b]:
    expect(page.locator('#round-clock')).to_have_text(re.compile(r'^\d+:\d\d$'))
    expect(page.locator('#boost')).to_be_enabled()
   expect(modal).to_be_visible()
   assert departed==[f'/room/{solo}/leave'],departed
   a.locator('#leave-cancel').click()
   expect(modal).to_be_hidden()
   expect(a.locator('#game')).to_be_visible()
   expect(b.locator('#boost')).to_be_enabled()
   board=a.locator('#board')
   expect(board).to_be_focused()
   with a.expect_response(lambda r:r.url.endswith('/input') and r.request.method=='POST') as control:
    a.keyboard.press('ArrowUp')
   assert control.value.ok
   assert departed==[f'/room/{solo}/leave'],departed
   leave.click()
   expect(modal).to_be_visible()
   a.keyboard.press('Escape')
   expect(modal).to_be_hidden()
   expect(board).to_be_focused()
   assert departed==[f'/room/{solo}/leave'],departed
   leave.click()
   expect(modal).to_be_visible()
   with permitted_leave() as yes:a.locator('#leave-accept').click()
   assert yes.value.ok
   expect(a.locator('#lobby')).to_be_visible()
   assert departed==[f'/room/{solo}/leave',f'/room/{room}/leave'],departed
   assert not errs,errs
   print(f'{mode} 390px / desktop: wait cancel direct, countdown prompt survived round start, Stay and Escape returned keyboard to the arena; no leave; next input accepted, confirm left once')
   browser.close()
 finally:
  server.terminate()
  assert server.wait(timeout=10)==0
