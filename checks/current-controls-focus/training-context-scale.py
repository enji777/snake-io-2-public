"""Actual local training diagnostics on an emulated 390-CSS-pixel, DPR-3 view."""
import os,re,subprocess,sys
from playwright.sync_api import sync_playwright,expect
mode=os.environ.get('SNAKE_QA_ENGINE','chromium')
with subprocess.Popen(['node','--input-type=module','-e',"""
 import {makeUnifiedServer} from './server.mjs';
 const app=makeUnifiedServer({dbPath:':memory:',roundOptions:{seconds:15,countdown:.4}});
 app.listen(0,'127.0.0.1',()=>console.log(app.address().port));
 process.once('SIGTERM',()=>void app.stop());
"""],cwd=sys.argv[1],stdout=subprocess.PIPE,text=True) as server:
 try:
  origin='http://127.0.0.1:'+str(int(server.stdout.readline()))
  with sync_playwright() as pw:
   browser=getattr(pw,mode).launch(executable_path=os.environ['SNAKE_QA_BROWSER'],**(
    {'args':['--no-sandbox','--no-proxy-server','--disable-dev-shm-usage']} if mode=='chromium' else {}))
   results={}
   for optical in (False,True):
    ctx=browser.new_context(viewport=dict(width=390,height=844),has_touch=True,device_scale_factor=3,service_workers='block')
    ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
    p=ctx.new_page();failures=[]
    p.on('pageerror',lambda e:failures.append(str(e)))
    p.goto(origin+'/',wait_until='domcontentloaded')
    menu=p.locator('#arcade-settings')
    menu.locator('summary').click()
    p.locator('#pref-frame-detail').check()
    if optical:
     p.locator('#pref-light-render').check()
     p.locator('#pref-minimap').select_option('off')
    p.locator('input[name="nick"]').fill('PrivateReportFixture')
    p.locator('select[name="arena"]').select_option('ice')
    p.locator('#solo').click()
    expect(p.locator('#status')).to_have_text('В сети')
    p.locator('#round-start').click()
    expect(p.locator('#boost')).to_be_enabled()
    p.locator('#board').focus()
    for i in range(10):
     if re.search(r'^95% интервалов ≤ \d+',p.locator('#frame-detail').inner_text()):break
     p.keyboard.press(['ArrowRight','ArrowDown','ArrowLeft','ArrowUp'][i%4])
     p.wait_for_timeout(450)
    expect(p.locator('#frame-detail')).to_have_text(re.compile(r'^95% интервалов ≤ \d+'),timeout=5000)
    size=p.locator('#board').evaluate('el=>{const r=el.getBoundingClientRect();return {w:el.width,h:el.height,cssW:r.width,cssH:r.height};}')
    p.locator('#leave').click()
    expect(p.locator('#lobby')).to_be_visible()
    if not menu.evaluate('el=>el.open'):menu.locator('summary').click()
    report=p.locator('#frame-report').input_value()
    assert f'Буфер отрисовки: {size["w"]}×{size["h"]} px · DPR 3' in report,report
    scales=[(size['w']/size['cssW']),(size['h']/size['cssH'])]
    assert f'{scales[0]:.2f}× по ширине, {scales[1]:.2f}× по высоте'.replace('.',',') in report,report
    assert 'Ориентация страницы: вертикальная' in report
    assert ('Мини-карта: выключена' if optical else 'Мини-карта: авто') in report
    assert 'DPR сообщает браузер' in report and 'Это не частота экрана и не пинг.' in report
    assert 'Тренировка: Обычная тренировка · Лёд · поле 1024×704 ед.' in report,report
    slow,total=map(int,re.search(r'>50 мс: (\d+) из (\d+)',report).groups())
    assert 0<=slow<=total and total>0 and 'PrivateReportFixture' not in report and not failures,report
    fast,regular,other,all_frames=map(int,re.search(r'7–10 мс — (\d+) · 15–19 мс — (\d+) · остальные — (\d+) · всего (\d+)',report).groups())
    assert fast+regular+other==all_frames==total,report
    results[optical]=(size['w'],size['h'],scales)
    ctx.close()
   assert results[True][0]<results[False][0] and results[True][1]<results[False][1],results
   print(f'{mode} 390 CSS px: reported DPR 3 independently; ordinary {results[False][:2]} vs light {results[True][:2]}; slow count and cadence ranges validated; no nick')
   browser.close()
 finally:
  server.terminate()
  assert server.wait(timeout=10)==0
