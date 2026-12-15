"""Verify the collection view and real authorized test fixture writes."""
import os,subprocess,sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright,expect
mode=os.environ.get('SNAKE_QA_ENGINE','chromium')
with subprocess.Popen(['node','--input-type=module','-e',"""
 import {makeUnifiedServer} from './server.mjs';
 const app=makeUnifiedServer({dbPath:':memory:'});
 app.listen(0,'127.0.0.1',()=>console.log(app.address().port));
 process.once('SIGTERM',()=>void app.stop());
"""],cwd=sys.argv[1],stdout=subprocess.PIPE,text=True) as server:
 try:
  origin='http://127.0.0.1:'+str(int(server.stdout.readline()))
  with sync_playwright() as pw:
   browser=getattr(pw,mode).launch(executable_path=os.environ['SNAKE_QA_BROWSER'],**(
    {'args':['--no-sandbox','--no-proxy-server','--disable-dev-shm-usage']} if mode=='chromium' else {}))
   for w,h in [(320,568),(390,844),(1280,800)]:
    ctx=browser.new_context(viewport=dict(width=w,height=h),has_touch=w<500,service_workers='block')
    ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
    p=ctx.new_page();failures=[];writes=[]
    p.on('pageerror',lambda e:failures.append(str(e)))
    p.on('request',lambda r:writes.append(urlparse(r.url).path) if r.method=='POST' else None)
    p.goto(origin+'/',wait_until='domcontentloaded')
    p.locator('#arcade-skins').click()
    shop=p.frame_locator('#shell-profile-frame')
    selector=shop.locator('#shop-view')
    expect(selector).to_be_hidden()
    auth=shop.locator('#auth')
    def register(nick):
     auth.locator('input[name="username"]').fill(nick)
     auth.locator('input[name="password"]').fill('local-test-72')
     auth.locator('[value="register"]').click()
     expect(shop.locator('#balance')).to_have_text('Игровые монеты: 100')
    register('Collection_'+str(w))
    expect(selector).to_have_value('all')
    items=shop.locator('#items>li')
    expect(items).to_have_count(12)
    nebula=shop.locator('[data-shop-row="nebula"]')
    expect(nebula.locator('.skin-shortfall')).to_have_text('До покупки: 50 монет')
    expect(nebula.locator('button')).to_be_disabled()
    selector.select_option('owned')
    expect(items).to_have_count(0)
    expect(shop.locator('#shop-view-note')).to_contain_text('нет купленных обликов')
    selector.select_option('affordable')
    expect(items).to_have_count(6)
    assert writes==['/api/account/register'],writes
    mint=shop.locator('[data-item-id="mint"]')
    mint.focus(); p.keyboard.press('Enter')
    expect(shop.locator('#shop-confirm')).to_be_visible()
    preview=shop.locator('#shop-confirm-preview')
    expect(preview.locator('[data-arena=night]')).to_have_text('Ночной биом')
    expect(preview.locator('[data-arena=ice]')).to_have_text('Лёд')
    assert preview.evaluate("e=>e.style.getPropertyValue('--swatch').trim()")== '#55f3a5'
    previews=preview.locator('svg').evaluate_all("nodes=>nodes.map(e=>[getComputedStyle(e).color,getComputedStyle(e.parentElement).backgroundColor])")
    assert len(previews)==2 and all(row[0]=='rgb(85, 243, 165)' for row in previews) and previews[0][1]!=previews[1][1],previews
    expect(shop.locator('#shop-confirm-balance')).to_have_text('После покупки по этой цене: 40 монет.')
    expect(shop.locator('#shop-cancel')).to_be_focused()
    shop.locator('#shop-cancel').click()
    expect(preview).to_be_hidden()
    assert writes==['/api/account/register'],writes
    expect(mint).to_be_focused()
    mint.press('Enter')
    expect(preview).to_be_visible()
    shop.locator('#shop-accept').click()
    expect(shop.locator('#balance')).to_have_text('Игровые монеты: 40')
    expect(items).to_have_count(0)
    expect(selector).to_be_focused()
    shortcut=shop.locator('#shop-last-purchase')
    expect(shortcut).to_have_text('Открыть покупку: Мята')
    shortcut.click()
    expect(selector).to_have_value('owned')
    expect(mint).to_be_focused()
    expect(shop.locator('#equipped')).to_have_text('Текущий облик: Обычный')
    assert '/api/account/equip' not in writes,writes
    expect(items).to_have_count(1)
    expect(items).to_contain_text('Мята')
    mint.focus();p.keyboard.press('Enter')
    expect(shop.locator('#equipped')).to_have_text('Текущий облик: Мята')
    expect(mint).to_be_disabled()
    expect(shop.locator('[data-shop-row="mint"]')).to_be_focused()
    assert writes.count('/api/account/buy')==1 and writes.count('/api/account/equip')==1,writes
    selector.select_option('all')
    expect(nebula.locator('.skin-shortfall')).to_have_text('До покупки: 110 монет')
    expect(nebula.locator('button')).to_be_disabled()
    expect(shop.locator('[data-shop-row="mint"] .skin-shortfall')).to_have_count(0)
    assert shop.locator('html').evaluate('el=>el.scrollWidth <= el.clientWidth + 1')
    shop.locator('#logout').click()
    expect(selector).to_be_hidden()
    register('OtherCollection_'+str(w))
    expect(selector).to_have_value('all')
    expect(shortcut).to_be_hidden()
    expect(shop.locator('#equipped')).to_have_text('Текущий облик: Обычный')
    selector.select_option('owned')
    expect(items).to_have_count(0)
    assert not failures,failures
    print(f'{mode} {w}×{h}: no purchases while filtering, one Mint purchase, price gap 50→110 with no extra write, shortcut and explicit equip, signed-out/reset scopes isolated')
    ctx.close()
   browser.close()
 finally:
  server.terminate()
  assert server.wait(timeout=10)==0
