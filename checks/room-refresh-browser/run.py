"""One real-browser regression, using a local game and synthetic directory responses."""
import json, os, re, subprocess, sys
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect
ROOT=Path(sys.argv[1]).resolve()
BIN=os.environ["SNAKE_QA_BROWSER"]
MODE=os.environ.get("SNAKE_QA_ENGINE","chromium")
def room(code,name,locked):
    return dict(code=code,name=name,host="QA Host",locked=locked,mode="timed",
                arena="ice",phase="joinable",players=1,capacity=4)
a=room("ABC234","Ледяная",True)
b=room("BCD345","Открытая",False)
with subprocess.Popen(["node","--input-type=module","-e","""
 await import('./server.mjs').then(({makeUnifiedServer})=>{
  const s=makeUnifiedServer({dbPath:':memory:'});
  s.listen(0,'127.0.0.1',()=>console.log(s.address().port));
 });
 """],cwd=ROOT,stdout=subprocess.PIPE,text=True) as server:
 try:
  origin="http://127.0.0.1:"+str(int(server.stdout.readline().strip()))
  with sync_playwright() as pw:
   browser=getattr(pw,MODE).launch(executable_path=BIN,**({"args":["--no-sandbox","--no-proxy-server","--disable-dev-shm-usage"]} if MODE=="chromium" else {}))
   for w,h in [(390,844),(1280,800)]:
    context=browser.new_context(viewport=dict(width=w,height=h),has_touch=w<500,service_workers="block")
    page=context.new_page()
    seen=[]; mutations=[];errors=[]
    state={"rooms":[a,b]}
    def route_local(route):
       u=urlparse(route.request.url)
       if f'{u.scheme}://{u.netloc}'!=origin: return route.abort()
       if route.request.method!="GET": mutations.append(u.path)
       if u.path=="/rooms":
           seen.append(state["rooms"])
           return route.fulfill(status=200,content_type="application/json",body=json.dumps(state))
       return route.continue_()
    context.route("**/*",route_local)
    page.on("pageerror",lambda e: errors.append(str(e)))
    page.goto(origin+"/",wait_until="domcontentloaded")
    page.locator("#room-directory summary").click()
    row=page.locator('button[data-room-code="ABC234"]')
    valid=page.locator('button[data-room-code="BCD345"]')
    status=page.locator("#room-directory-status")
    expect(row).to_contain_text("Ледяная")
    expect(valid).not_to_have_attribute("aria-disabled","true")
    row.focus()
    state["rooms"]=[b,{"unreadable":True}]
    page.locator("#refresh-room-directory").evaluate("el=>el.click()")
    expect(status).to_contain_text("Часть комнат")
    expect(row).to_be_focused()
    expect(row).to_have_attribute("aria-disabled","true")
    expect(row).to_contain_text("Доступность не подтверждена")
    expect(valid).not_to_have_attribute("aria-disabled","true")
    page.keyboard.press("Enter")
    assert not mutations,mutations
    page.locator("#room-filter-summary").click()
    availability=page.locator("#room-filter-access")
    availability.select_option("seats")
    expect(row).to_be_hidden()
    expect(valid).to_be_visible()
    availability.select_option("all")
    expect(row).to_be_visible()
    state["rooms"]=[a,b,dict(a,locked=False,phase="full")]
    page.locator("#refresh-room-directory").evaluate("el=>el.click()")
    expect(status).to_contain_text("Часть комнат")
    expect(row).to_have_attribute("aria-disabled","true")
    row.focus()
    page.keyboard.press("Enter")
    assert not mutations,mutations
    state["rooms"]=[b]
    page.locator("#refresh-room-directory").evaluate("el=>el.click()")
    expect(row).to_have_count(0)
    expect(page.locator("#refresh-room-directory")).to_be_focused()
    expect(status).to_contain_text("Комнат в списке: 1")
    state["rooms"]=[a,b]
    page.locator("#refresh-room-directory").click()
    expect(row).to_contain_text("Нужен пароль")
    expect(row).not_to_have_attribute("aria-disabled","true")
    row.click()
    password=page.locator('input[name="roomPassword"]')
    expect(password).to_be_focused()
    password.fill('local-synthetic')
    state["rooms"]=[b,{"unreadable":True}]
    page.locator("#refresh-room-directory").evaluate("el=>el.click()")
    expect(status).to_contain_text("Часть комнат")
    expect(page.locator("#submit")).to_be_disabled()
    expect(password).to_have_value('local-synthetic')
    state["rooms"]=[a,b]
    page.locator("#refresh-room-directory").evaluate("el=>el.click()")
    expect(page.locator("#submit")).to_be_enabled()
    expect(password).to_have_value('local-synthetic')
    assert not errors,errors
    assert not mutations,mutations
    print(f'{MODE} {w}×{h}: retained focus, excluded stale rooms from joins and filters, no join on conflicting duplicate, recovery preserved draft; {len(seen)} local list reads')
    context.close()
   browser.close()
 finally:
  server.terminate()
  server.wait(timeout=10)
