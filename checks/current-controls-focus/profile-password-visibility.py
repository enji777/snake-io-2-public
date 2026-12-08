"""Loopback Chrome on real profile form, generated test credentials never printed."""
import os,sys,json,secrets
from hashlib import sha256
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect,sync_playwright

root=(Path(sys.argv[1]).resolve() if len(sys.argv)>1 else Path(__file__).resolve().parents[2]); baseline=Path(sys.argv[2]).resolve() if len(sys.argv)>2 else None
sys.path.insert(0,str(root/'checks/current-controls-focus'))
from run import app

PROBE=r"""(() => {
 const q=window.passwordQa={writes:0,typesAtAuthSend:[]};
 const original=Storage.prototype.setItem;
 Storage.prototype.setItem=function(...args){q.writes++;return original.apply(this,args);};
 const request=window.fetch;
 window.fetch=function(url,options){
  if(options?.method==='POST'&&/\/api\/account\/(register|login)$/.test(String(url)))
   q.typesAtAuthSend.push(document.querySelector('#auth-password')?.type);
  return request.apply(this,arguments);
 };
})()"""
HIDE="""el=>{
 const doc=el.ownerDocument;
 Object.defineProperty(doc,'hidden',{configurable:true,value:true});
 doc.dispatchEvent(new Event('visibilitychange'));
}"""
UNHIDE="""el=>{
 const doc=el.ownerDocument;delete doc.hidden;
 doc.dispatchEvent(new Event('visibilitychange'));
}"""
STORAGE="""el=>{
 const {localStorage,sessionStorage,passwordQa}=el.ownerDocument.defaultView;
 return JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage),passwordQa.writes]);
}"""

def make(browser,origin,width,is_touch,js=True):
    context=browser.new_context(viewport={'width':width,'height':844},has_touch=is_touch,
                                is_mobile=is_touch,locale='ru-RU',service_workers='block',java_script_enabled=js)
    context.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
    return context

def exercise(browser,origin,width,touch,embedded):
    context=make(browser,origin,width,touch)
    try:
        page=context.new_page()
        page.add_init_script(PROBE)
        page.set_default_timeout(6000)
        if embedded:page.goto(origin+'/',wait_until='domcontentloaded')
        posts=[]; page.on('request',lambda r:posts.append(urlsplit(r.url).path)
            if r.method=='POST' and r.url.startswith(origin+'/api/account/') else None)
        errs=[];page.on('pageerror',lambda e:errs.append(type(e).__name__))
        def activate(target):
            if touch:target.tap()
            else:target.press('Enter')
        def reveal():
            if embedded:
                activate(page.locator('#shell-account-button'))
                return page.frame_locator('#shell-profile-frame')
            page.goto(origin+'/profile',wait_until='domcontentloaded')
            return page
        form=reveal()
        pwd,toggle,name,login,register=[form.locator(q) for q in (
            '#auth-password','#auth-password-toggle','#auth [name=username]','#auth [value=login]','#auth [value=register]')]
        expect(toggle).to_be_visible()
        expect(toggle).to_have_accessible_name('Показать пароль')
        expect(toggle).to_have_attribute('type','button')
        expect(toggle).to_have_attribute('aria-controls','auth-password')
        expect(pwd).to_have_attribute('type','password')
        assert toggle.bounding_box()['height']>=44
        generated=secrets.token_urlsafe(18)
        name.fill('Loopback'+secrets.token_hex(4))
        pwd.fill(generated)
        snap=pwd.evaluate(STORAGE)
        toggle.evaluate('el=>el.click()')
        expect(pwd).to_have_attribute('type','password')
        activate(toggle)
        expect(toggle).to_have_accessible_name('Скрыть пароль')
        expect(pwd).to_have_attribute('type','text')
        assert pwd.input_value()==generated
        activate(toggle)
        expect(toggle).to_have_accessible_name('Показать пароль')
        expect(pwd).to_have_attribute('type','password')
        assert pwd.input_value()==generated
        activate(toggle)
        assert not posts and pwd.evaluate(STORAGE)==snap
        pwd.evaluate(HIDE)
        expect(pwd).to_have_attribute('type','password')
        expect(toggle).to_have_accessible_name('Показать пароль')
        assert pwd.input_value()==generated
        pwd.evaluate(UNHIDE)
        expect(pwd).to_have_attribute('type','password')
        assert not posts
        activate(toggle)
        with page.expect_response(lambda r:r.request.method=='POST' and r.url==origin+'/api/account/login') as failed:
            activate(login)
        assert failed.value.status==401,failed.value.status
        expect(pwd).to_have_attribute('type','password')
        expect(toggle).to_have_accessible_name('Показать пароль')
        assert pwd.evaluate('el=>el.ownerDocument.defaultView.passwordQa.typesAtAuthSend')==['password']
        expect(toggle).to_be_enabled()
        activate(toggle)
        with page.expect_response(lambda r:r.request.method=='POST' and r.url==origin+'/api/account/register') as registered:
            activate(register)
        assert registered.value.status==201,registered.value.status
        expect(form.locator('#nick')).to_be_visible()
        assert pwd.evaluate('el=>el.ownerDocument.defaultView.passwordQa.typesAtAuthSend')==['password','password']
        with page.expect_response(lambda r:r.request.method=='POST' and r.url==origin+'/api/account/logout') as loggedout:
            activate(form.locator('#logout'))
        assert loggedout.value.status==200,loggedout.value.status
        expect(pwd).to_be_visible()
        expect(pwd).to_have_attribute('type','password')
        expect(toggle).to_have_accessible_name('Показать пароль')
        assert pwd.input_value()==''
        pwd.fill(generated)
        activate(toggle)
        expect(pwd).to_have_attribute('type','text')
        if embedded:
            activate(page.locator('[data-shell-close="shell-profile"]'))
            expect(page.locator('#shell-profile')).to_be_hidden()
        form=reveal()
        expect(form.locator('#auth-password')).to_have_attribute('type','password')
        expect(form.locator('#auth-password-toggle')).to_have_accessible_name('Показать пароль')
        assert posts==['/api/account/login','/api/account/register','/api/account/logout'] and not errs,(posts,errs)
        return dict(width=width,embedded=embedded,toggleOnlyTrusted=True,noToggleAuthRequestsOrStorageWrites=True,
                    masksBeforeFailedAndSuccessfulAuthRequests=True,hiddenDocumentMasks=True,
                    logoutClearsAndMasks=True,closedReopenedMasks=True)
    finally:context.close()

def degraded(browser,origin,js,old_runtime):
    context=make(browser,origin,320,True,js=js)
    try:
        page=context.new_page()
        loaded=[]
        if old_runtime:
            old=(baseline/'accounts/panel.js').read_bytes()
            def older(route):
                loaded.append(True)
                route.fulfill(status=200,content_type='text/javascript; charset=utf-8',body=old)
            page.route(origin+'/panel.js',older)
        page.goto(origin+'/profile',wait_until='networkidle')
        assert loaded==([True] if old_runtime else [])
        expect(page.locator('#auth-password-toggle')).to_have_count(1)
        expect(page.locator('#auth-password-toggle')).to_be_hidden()
        expect(page.locator('#auth-password')).to_have_attribute('type','password')
        return True
    finally:context.close()

with app() as origin,sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM'],
              args=['--no-proxy-server','--disable-dev-shm-usage']) as browser:
    out={'chromium':browser.version,'proof':[exercise(browser,origin,320,True,True),exercise(browser,origin,1280,False,False)],
         'hiddenControlWithJsOff':degraded(browser,origin,False,False),
         'hiddenControlWithOlderPanelJs':(degraded(browser,origin,True,True) if baseline else None),
         'panelSha256':sha256((root/'accounts/panel.js').read_bytes()).hexdigest()}
    print(json.dumps(out,ensure_ascii=False))
