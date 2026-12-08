import os,json,re,subprocess,time,urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
server=subprocess.Popen(['node',str(Path(__file__).with_name('server.mjs'))],stdout=subprocess.PIPE,text=True)
cfg=json.loads(server.stdout.readline())
url=cfg['base']
def select(page,css):return page.locator(css)
def shown(p,css):expect(select(p,css)).to_be_visible(timeout=9000)
def text(p,css,msg):expect(select(p,css)).to_contain_text(msg,timeout=9000)
def qa(path):
 with urllib.request.urlopen(url+'/__qa/'+path,timeout=3) as r:assert r.read()==b'ok'
try:
 with sync_playwright() as pw:
  browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
  def player(label,w):
   p=browser.new_page(viewport={'width':w,'height':844},has_touch=w<500,is_mobile=w<500,extra_http_headers={'X-QA-Browser':label})
   p.on('pageerror',lambda e: errors.append(str(e)))
   p.goto(url)
   select(p,'#code').fill(cfg['code'])
   p.get_by_role('button',name='Войти в игру').click()
   shown(p,'#lobby')
   return p
  errors=[]
  a=player('a',1280);b=player('b',390)
  select(a,'[name=nick]').fill('Pilot A');select(b,'[name=nick]').fill('Pilot B')
  select(a,'#quick').click();select(b,'#quick').tap()
  for p in (a,b):expect(select(p,'#round-clock')).to_have_text(re.compile(r'^\d+:\d\d$'),timeout=8500)
  qa('a/proxy')
  shown(a,'#game')
  text(a,'#status','Нет связи')
  expect(select(a,'#round-clock')).to_have_text('—')
  expect(select(a,'#round-clock')).to_have_attribute('aria-label','Время недоступно без связи')
  text(a,'#round-link-note','Раунд продолжается без паузы')
  # The peer still sees a live clock, and the same tracked seat returns.
  expect(select(b,'#round-link-note')).to_be_hidden()
  text(a,'#status','В сети')
  expect(select(a,'#round-link-note')).to_be_hidden()
  expect(select(a,'#round-clock')).to_have_text(re.compile(r'^\d+:\d\d$'))
  expect(select(a,'#round-clock')).to_have_attribute('aria-label','Оставшееся время')
  text(b,'#status','В сети')
  print('Proxy HTML 404 did not drop the same room; active stream restored.',flush=True)
  qa('b/stalled')
  text(b,'#status','Нет связи')
  expect(select(b,'#round-clock')).to_have_text('—')
  text(b,'#round-link-note','Раунд продолжается без паузы')
  start=time.monotonic()
  text(b,'#status','В сети')
  assert time.monotonic()-start>=5.2
  print('Hung response without snapshots was abandoned and reconnected.',flush=True)
  for p in (a,b):expect(select(p,'#round-results')).to_be_visible(timeout=22000)
  results=lambda p:[x.replace(' (ты)','') for x in select(p,'#round-results li').all_text_contents()]
  assert results(a)==results(b)
  print('Both clients see identical final.',flush=True)
  b.context.clear_cookies()
  qa('b/drop')
  shown(b,'#lobby')
  text(b,'#lobby-status','Истёк доступ к закрытому тесту')
  shown(b,'#lobby-access')
  select(b,'#lobby-access').tap()
  shown(b,'#code')
  select(b,'#code').fill(cfg['code'])
  b.get_by_role('button',name='Войти в игру').tap()
  shown(b,'#lobby')
  assert not errors,errors
  print('Expired access returned to the gate and a fresh code entry worked.',flush=True)
finally:
 server.terminate()
 try:server.wait(timeout=7)
 except subprocess.TimeoutExpired:server.kill()
