"""Classic mode matrix on a newly owned, loopback-only browser fixture."""
import os, json, select, subprocess, sys
from pathlib import Path
if sys.argv[1:] != ['--owned-classic-mode-matrix']:
 print('SKIP: pass --owned-classic-mode-matrix')
 sys.exit(0)
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[2]
CHROMIUM=os.environ.get('CHROMIUM_PATH','/tmp/snake-one-deb/root/usr/lib/chromium/chromium-headless-shell')
NODE="""import {makeUnifiedServer} from './server.mjs';
 const app=makeUnifiedServer({dbPath:':memory:'});
 app.listen(0,'127.0.0.1',()=>console.log(app.address().port));
 process.on('SIGTERM',async()=>{await app.stop();process.exit(0)});"""
child=subprocess.Popen(['node','--disable-warning=ExperimentalWarning','--input-type=module','-e',NODE],cwd=ROOT,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
if not select.select([child.stdout],[],[],12)[0]:
 child.terminate();child.wait(8);raise RuntimeError('fixture_not_ready')
origin='http://127.0.0.1:'+str(int(child.stdout.readline().strip()))
modes=['Классика','На время','Выживание','Команды','Король холма']
arenas=['Луг','Лёд','Лава']
def check(browser,width, mobile, combos):
 context=browser.new_context(viewport={'width':width,'height':844 if mobile else 900},has_touch=mobile,is_mobile=mobile)
 page=context.new_page()
 page.set_default_timeout(5000)
 errors=[]
 page.on('pageerror',lambda e: errors.append(type(e).__name__))
 # Browser blocks all third-party dependencies and uses only the owned listener.
 context.route('**/*',lambda route: route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
 page.goto(origin+'/')
 opener=page.locator('#shell-classic-button')
 shell=page.locator('#shell-classic')
 close=shell.get_by_role('button',name='Выйти из классики в меню')
 def act(loc):
  if mobile:loc.tap()
  else:loc.focus();page.keyboard.press('Enter')
 def open_classic():
  act(opener);expect(shell).to_be_visible()
  frame=page.frame_locator('#shell-classic-frame')
  expect(frame.locator('#go')).to_have_text('Играть')
  expect(frame.locator('#ov')).to_be_visible()
  return frame
 def select_target(frame,selector,name,options):
  button=frame.locator(selector)
  for _ in options:
   if button.inner_text().endswith(': '+name):return
   act(button)
  expect(button).to_have_text(('Режим: ' if selector=='#md' else 'Арена: ')+name)
 def minimap(frame):return frame.locator('#mm').evaluate('c=>c.toDataURL()')
 def wait_motion(frame,start):
  from time import monotonic
  end=monotonic()+2
  while monotonic()<end:
   if minimap(frame)!=start:return
   page.wait_for_timeout(70)
  raise AssertionError('no painted minimap motion')
 frame=open_classic()
 out=[]
 for m,a in combos:
  act(frame.locator('#shop>summary'))
  select_target(frame,'#md',m,modes);select_target(frame,'#ar',a,arenas)
  expect(frame.locator('#sm')).to_contain_text(m+' · Арена: '+a+' ·')
  act(frame.locator('#shop>summary'))
  act(frame.locator('#go'))
  expect(frame.locator('#ov')).to_be_hidden()
  wait_motion(frame,minimap(frame))
  if m=='Выживание':expect(frame.locator('#fx')).to_contain_text('Ботов')
  if m=='Команды':expect(frame.locator('#fx')).to_contain_text('Синие')
  if m in ('На время','Команды','Король холма'):expect(frame.locator('#fx')).to_contain_text('Время')
  act(frame.locator('#ps'))
  expect(frame.locator('#t')).to_have_text('Пауза')
  expect(frame.locator('#go')).to_have_text('Продолжить')
  page.wait_for_timeout(60)
  frozen=minimap(frame);page.wait_for_timeout(210);assert minimap(frame)==frozen
  act(frame.locator('#go'));expect(frame.locator('#ov')).to_be_hidden()
  wait_motion(frame,frozen)
  act(close)
  expect(shell).to_be_hidden()
  # Native close dispatches its close event asynchronously. Wait for unload.
  expect(page.locator('#shell-classic-frame[src]')).to_have_count(0)
  expect(opener).to_be_focused()
  frame=open_classic()
  expect(frame.locator('#sm')).to_contain_text(m+' · Арена: '+a+' ·')
  out.append([m,a])
 assert not errors, errors
 context.close()
 return {'width':width,'touch':mobile,'passed':out,'pauseFreezesPaintedMinimap':True,'resumeRestartsMotion':True,
  'closeUnloadsAndReopenFreshRunWithSavedModeArena':True,'focusReturned':True,'componentErrors':len(errors)}
try:
 with sync_playwright() as pw:
  browser=pw.chromium.launch(executable_path=CHROMIUM)
  try:
   print(json.dumps({'chromium':browser.version,'cases':[check(browser,390,True,[(m,a) for m in modes for a in arenas]),
                       check(browser,320,True,[('На время','Лёд')]),check(browser,1280,False,[('Команды','Лава')])]},ensure_ascii=False),flush=True)
  finally:browser.close()
finally:
 child.terminate();child.wait(8)
 assert child.returncode==0
 assert not child.stderr.read()
