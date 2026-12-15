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
   for w,h in [(320,568),(390,844),(1280,800)]:
    context=browser.new_context(viewport=dict(width=w,height=h),has_touch=w<500,service_workers="block")
    page=context.new_page()
    seen=[]; mutations=[];errors=[]
    state={"rooms":[a,b]}
    held=[]
    def route_local(route):
       u=urlparse(route.request.url)
       if f'{u.scheme}://{u.netloc}'!=origin: return route.abort()
       if route.request.method!="GET": mutations.append(u.path)
       if u.path=="/room" and route.request.method=="POST" and "refusal" in state:
           return route.fulfill(status=409,content_type="application/json",body=json.dumps({"error":state["refusal"]}))
       if u.path=="/rooms":
           seen.append(state["rooms"])
           if state.get("hold"):
               held.append(route)
               return
           if "failure" in state:
               code=state["failure"]
               return route.fulfill(status=code,content_type="application/json",body=json.dumps({"error":"server_draining" if code==503 else "fixture_unavailable"}))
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
    access=page.locator('#room-access')
    access.select_option('code')
    page.locator('#room-name').fill('Локальный черновик')
    page.locator('#room-directory-visibility').click()
    expect(access).to_have_value('open')
    expect(access).to_be_focused()
    expect(page.locator('#room-name')).to_have_value('Локальный черновик')
    assert not mutations
    page.locator('#room-directory summary').click()
    expect(row).not_to_have_attribute('aria-disabled','true')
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
    # A bad unrelated row must not hide a valid update for this selection.
    state["rooms"]=[dict(a,phase="full",players=a["capacity"]),b,{"unreadable":True}]
    page.locator("#refresh-room-directory").evaluate("el=>el.click()")
    expect(status).to_contain_text("Часть комнат")
    expect(row).to_contain_text("Мест нет")
    expect(page.locator("#submit")).to_be_disabled(timeout=1800)
    expect(password).to_have_value('local-synthetic')
    password.press("Enter")
    assert not mutations,mutations
    state["rooms"]=[a,b]
    page.locator("#refresh-room-directory").evaluate("el=>el.click()")
    expect(page.locator("#submit")).to_be_enabled()
    assert not mutations,mutations
    for failure,label in [(500,"Не удалось загрузить"),(503,"Сервер завершает")]:
     password.focus()
     state["failure"]=failure
     page.locator("#refresh-room-directory").evaluate("el=>el.click()")
     expect(status).to_contain_text(label)
     expect(row).to_have_attribute("aria-disabled","true")
     expect(page.locator("#submit")).to_be_disabled()
     expect(password).to_be_focused()
     expect(password).to_have_value('local-synthetic')
     password.press("Enter")
     assert not mutations,mutations
     # Closing the directory must not make an unconfirmed room joinable.
     page.locator("#room-directory").evaluate("el=>{el.addEventListener('toggle',()=>{el.dataset.testClosed=String(!el.open)},{once:true});el.open=false}")
     expect(page.locator("#room-directory")).to_have_attribute("data-test-closed","true")
     page.locator("#room-directory").evaluate("el=>{delete el.dataset.testClosed}")
     expect(page.locator("#submit")).to_be_disabled()
     password.press("Enter")
     assert not mutations,mutations
     del state["failure"]
     retry=page.locator("#recheck-listed-room")
     retry.click()
     expect(page.locator("#room-directory")).not_to_have_attribute("open","")
     expect(password).to_be_focused()
     expect(page.locator("#submit")).to_be_enabled()
     expect(retry).to_be_hidden()
     expect(password).to_have_value('local-synthetic')
     page.locator('#room-directory summary').click()
     expect(row).not_to_have_attribute('aria-disabled','true')
    state["rooms"]=[b,{"unreadable":True}]
    page.locator("#refresh-room-directory").evaluate("el=>el.click()")
    expect(status).to_contain_text("Часть комнат")
    expect(page.locator("#submit")).to_be_disabled()
    expect(page.locator("#friend-code-note")).to_contain_text("Не удалось подтвердить комнату.")
    expect(password).to_have_value('local-synthetic')
    state["rooms"]=[a,b]
    page.locator("#refresh-room-directory").evaluate("el=>el.click()")
    expect(page.locator("#submit")).to_be_enabled()
    expect(password).to_have_value('local-synthetic')
    directory=page.locator("#room-directory")
    # Simulate the lifecycle DOM events in a real browser. Test both while
    # collapsed: opening the directory is an explicit choice, not a side effect.
    for cause in ("visibility","offline","history"):
     directory.evaluate("el=>{el.addEventListener('toggle',()=>{el.dataset.testClosed=String(!el.open)},{once:true});el.open=false}")
     expect(directory).to_have_attribute("data-test-closed","true")
     directory.evaluate("el=>{delete el.dataset.testClosed}")
     expect(page.locator("#submit")).to_be_enabled()
     password.focus()
     reads=len(seen)
     state["hold"]=True
     page.evaluate("""cause=>{
       if(cause==='history'){
         dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));
         dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
         return;
       }
       const key=cause==='visibility'?'hidden':'onLine';
       const target=cause==='visibility'?document:navigator;
       const next=cause==='visibility'?true:false;
       const event=(type)=>(cause==='visibility'?document:window).dispatchEvent(new Event(type));
       Object.defineProperty(target,key,{configurable:true,value:next});
       event(cause==='visibility'?'visibilitychange':'offline');
       delete target[key];
       event(cause==='visibility'?'visibilitychange':'online');
     }""",cause)
     expect(page.locator("#friend-code-note")).to_contain_text("Проверяю")
     expect(page.locator("#submit")).to_have_attribute("aria-disabled","true")
     expect(retry).to_have_attribute("aria-disabled","true")
     expect(password).to_be_focused()
     expect(password).to_have_value('local-synthetic')
     password.press("Enter")
     assert len(held)==1 and len(seen)==reads+1 and not mutations,(cause,seen,mutations)
     del state["hold"]
     if cause=="history":
      held.pop().fulfill(status=500,content_type="application/json",body='{}')
      expect(page.locator("#friend-code-note")).to_contain_text("Не удалось подтвердить комнату")
      expect(retry).to_be_enabled()
      expect(password).to_have_value('local-synthetic')
      retry.click()
      reads+=1
     else:
      held.pop().fulfill(status=200,content_type="application/json",body=json.dumps(state))
     expect(page.locator("#submit")).to_be_enabled()
     expect(retry).to_be_hidden()
     expect(password).to_have_value('local-synthetic')
     assert len(seen)==reads+1,(cause,seen)
     expect(directory).not_to_have_attribute('open','')
     expect(password).to_be_focused()
     page.locator('#room-directory summary').click()
     expect(row).not_to_have_attribute('aria-disabled','true')
    # Open-list restore must fetch once, even if the browser reports visibility
    # alongside persisted pagehide/pageshow. A full room keeps the password.
    reads=len(seen)
    state["rooms"]=[dict(a,phase="full",players=a["capacity"]),b]
    page.evaluate("""()=>{
       dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));
       document.dispatchEvent(new Event('visibilitychange'));
       dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
       document.dispatchEvent(new Event('visibilitychange'));
    }""")
    expect(row).to_contain_text("Мест нет")
    expect(page.locator("#submit")).to_be_disabled()
    expect(password).to_have_value('local-synthetic')
    assert len(seen)==reads+1 and not mutations,(seen,mutations)
    state["rooms"]=[a,b]
    page.locator("#refresh-room-directory").click()
    expect(page.locator("#submit")).to_be_enabled()
    assert not errors,errors
    assert not mutations,mutations
    # The first explicit admission raced a room becoming full. The
    # collapsed directory must not leave the stale selection actionable.
    directory.evaluate("el=>{el.addEventListener('toggle',()=>{el.dataset.testClosed=String(!el.open)},{once:true});el.open=false}")
    expect(directory).to_have_attribute("data-test-closed","true")
    state["refusal"]="room_full"
    with page.expect_response(lambda response: response.url==origin+"/room" and response.status==409):
     page.locator("#submit").click()
    expect(page.locator("#lobby-status")).to_contain_text("заполнена")
    expect(retry).to_be_visible(timeout=2500)
    expect(page.locator("#submit")).to_be_disabled()
    expect(password).to_have_value('local-synthetic')
    password.press("Enter")
    assert mutations==['/room'],mutations
    reads=len(seen)
    state["rooms"]=[dict(a,phase="full",players=a["capacity"]),b]
    retry.click()
    expect(retry).to_be_hidden()
    expect(row).to_contain_text("Мест нет")
    expect(page.locator("#submit")).to_be_disabled()
    expect(password).to_have_value('local-synthetic')
    assert len(seen)==reads+1 and mutations==['/room'],(seen,mutations)
    expect(directory).not_to_have_attribute('open','')
    expect(password).to_be_focused()
    state["rooms"]=[a,b]
    page.locator('#room-directory summary').click()
    expect(page.locator("#submit")).to_be_enabled()
    expect(password).to_have_value('local-synthetic')
    assert len(seen)==reads+2 and mutations==['/room'] and not errors,(seen,mutations,errors)
    print(f'{MODE} {w}×{h}: retained focus, excluded stale rooms from joins and filters, no join on conflicting duplicate, recovery after 500, maintenance, partial replies, closed-list resume, reconnect and refusal preserved draft; {len(seen)} local list reads')
    context.close()
   browser.close()
 finally:
  server.terminate()
  server.wait(timeout=10)
