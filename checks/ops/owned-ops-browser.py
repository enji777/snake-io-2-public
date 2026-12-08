from pathlib import Path
from subprocess import Popen, PIPE, run
import os
import tempfile
import json
from playwright.sync_api import sync_playwright, expect
fixture_path=Path(__file__).with_name("owned-ops-browser-fixture.mjs").resolve()

workspace=tempfile.TemporaryDirectory(prefix="ops-browser-fixture-")
os.chdir(workspace.name)
run(["openssl","req","-x509","-newkey","rsa:2048","-sha256","-nodes","-days","1","-subj","/CN=Disposable Browser Test",
     "-addext","subjectAltName=IP:127.0.0.1","-keyout","key.pem","-out","cert.pem"],capture_output=True,check=True)
server=Popen(["node",str(fixture_path)],stdin=PIPE,stdout=PIPE,stderr=PIPE,text=True)
try:
    origin=server.stdout.readline().strip()
    if not origin.startswith("https://127.0.0.1:"):
        raise RuntimeError(server.communicate(timeout=5))
    with sync_playwright() as pw:
        browser=pw.chromium.launch(headless=True,executable_path=os.environ.get("CHROMIUM"),args=["--disable-dev-shm-usage"])
        def newpage(width=1280):
            return browser.new_page(viewport={"width":width,"height":800 if width==1280 else 680},
                                    has_touch=width<400, is_mobile=width<400, ignore_https_errors=True)
        def visit(p,path): return p.goto(origin+path,wait_until="domcontentloaded")
        def sign(p):
            visit(p,'/')
            p.locator('#code').fill('owned-browser-fixture-game')
            p.get_by_role('button',name='Войти в игру').click()
            assert p.context.cookies()[0]['name']=='snake_staging'
        def formfit(p,width):
            fit=p.evaluate('''() => ({inner:innerWidth, scroll:document.documentElement.scrollWidth,
                       button:document.querySelector("button")?.getBoundingClientRect().height||99})''')
            assert fit['inner']==fit['scroll']==width and fit['button']>=44, fit
        def operator(p,width,test_wrong=False):
            assert visit(p,'/ops').status==401
            sign(p)
            assert visit(p,'/api/ops/status').json()=={'error':'operator_access_required'}
            assert visit(p,'/ops').status==200
            expect(p.get_by_label('Код оператора')).to_be_visible()
            formfit(p,width)
            if test_wrong:
                p.get_by_label('Код оператора').fill('not-the-operator')
                with p.expect_response(lambda r:r.url==origin+'/ops/access') as rejected:
                    p.get_by_role('button',name='Открыть панель').click()
                assert rejected.value.status==401,(rejected.value.status,rejected.value.request.header_value('origin'),rejected.value.request.header_value('sec-fetch-site'))
                expect(p.get_by_role('status')).to_have_text('Код не подошёл.')
            p.get_by_label('Код оператора').fill('owned-browser-fixture-ops')
            with p.expect_response(lambda r:r.url==origin+'/ops/access') as accepted:
                p.get_by_role('button',name='Открыть панель').click()
            assert accepted.value.status==303
            assert accepted.value.request.header_value('origin')==origin
            assert accepted.value.header_value('referrer-policy')=='no-referrer'
            expect(p.get_by_role('heading',name='Матчи',exact=True)).to_be_visible()
            expect(p.get_by_role('heading',name='Награды')).to_be_visible()
            expect(p.get_by_role('heading',name='Прерванные матчи')).to_be_visible()
            expect(p.get_by_role('heading',name='Заблокированные начисления')).to_be_visible()
            expect(p.locator('#ops-block-invariant')).to_have_text('1')
            expect(p.locator('#ops-block-dependency')).to_have_text('1')
            expect(p.locator('#ops-abort-restart')).to_have_text('1')
            expect(p.locator('#ops-abort-roster')).to_have_text('1')
            assert 'private-restart-fixture' not in p.content() and 'private-synthetic-payload' not in p.content()
            assert p.locator('form, button, script').count()==0
            assert p.get_by_role('link').count()==1
            assert p.get_by_role('link',name='Обновить').get_attribute('href')=='/ops'
            cookie=[c for c in p.context.cookies() if c['name']=='snake_ops'][0]
            assert cookie['httpOnly'] and cookie['secure'] and cookie['sameSite']=='Strict'
            assert 'snake_ops' not in p.evaluate('document.cookie')
            formfit(p,width)
            assert p.locator('#ops-queued').inner_text()=='1' and p.locator('#ops-review').inner_text()=='1'
            assert 'private-fixture' not in p.content() and 'private-block-' not in p.content()
            api=p.context.request.get(origin+'/api/ops/status')
            assert api.status==200 and api.json()['blocks']=={'invariantReview':1,'dependencyReview':1}
            assert 'private-block-' not in api.text() and 'private-fixture' not in api.text()
        desktop=newpage(); operator(desktop,1280,True)
        phone320=newpage(320); operator(phone320,320)
        phone390=newpage(390); operator(phone390,390)
        a,b=newpage(390),newpage()
        for p in (a,b): sign(p)
        def req(p,path,data=None,token=None):
            return p.evaluate('''async ({path,data,token}) => {
              const r=await fetch(path,{method:data!=null?'POST':'GET',headers:{
                ...(data!=null?{'content-type':'application/json'}:{}),
                ...(token?{'authorization':'Bearer '+token}:{})},body:data!=null?JSON.stringify(data):undefined});
              return {status:r.status,body:await r.json()};
            }''',{'path':path,'data':data,'token':token})
        assert req(a,'/api/account/register',{'username':'BrowserOpsFixture','password':'only-a-disposable-browser-password-27'})['status']==201
        room=req(a,'/room',{'mode':'timed','nick':'owner-browser-fixture'})
        assert room['status']==201,room
        aroom=room['body']; base='/room/'+aroom['room']
        peer=req(b,'/room',{'code':aroom['room'],'nick':'guest-browser-fixture'})
        assert peer['status']==201,peer
        broom=peer['body']
        def stream(p,token):
            p.evaluate('''({base,token}) => {
              window.fixtureSse={phase:null,final:null,error:null,connected:false};
              void (async () => {
                const state=window.fixtureSse;
                try {
                  const r=await fetch(base+'/stream',{headers:{authorization:'Bearer '+token}});
                  if(!r.ok)throw Error('http '+r.status);
                  const rdr=r.body.getReader(),dec=new TextDecoder();
                  let buf='';
                  for(;;){
                    const {value,done}=await rdr.read();
                    if(done)throw Error('ended before final');
                    buf+=dec.decode(value,{stream:true});
                    for(let i;(i=buf.indexOf('\\n\\n'))>=0;){
                      const frame=buf.slice(0,i);buf=buf.slice(i+2);
                      if(frame.startsWith('event: heartbeat\\ndata: ')){
                        const {proof}=JSON.parse(frame.slice(23));
                        const ack=await fetch(base+'/heartbeat',{method:'POST',
                          headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({proof})});
                        if(!ack.ok)throw Error('heartbeat '+ack.status);
                        continue;
                      }
                      if(!frame.startsWith('event: snapshot\\ndata: '))continue;
                      const data=JSON.parse(frame.slice(22));
                      state.connected=true;state.phase=data.round?.phase;
                      if(state.phase==='finished'){state.final=data.round;await rdr.cancel();return;}
                    }
                  }
                }catch(e){state.error=e.message;}
              })();
            }''',{'base':base,'token':token})
            p.wait_for_function('() => window.fixtureSse.connected || window.fixtureSse.error')
            assert not p.evaluate('window.fixtureSse.error'),p.evaluate('window.fixtureSse')
        stream(a,aroom['token']); stream(b,broom['token'])
        desktop_requests=[]
        desktop.on('request',lambda r:desktop_requests.append((r.method,r.url)))
        assert req(a,base+'/start-round',{},aroom['token'])['status']==200
        a.wait_for_function("() => window.fixtureSse.phase==='active'",timeout=3500)
        desktop.get_by_role('link',name='Обновить').click()
        expect(desktop.locator('#ops-active')).to_have_text('1')
        phone390.get_by_role('link',name='Обновить').click()
        expect(phone390.locator('#ops-active')).to_have_text('1')
        for p in (a,b):
            p.wait_for_function("() => window.fixtureSse.final || window.fixtureSse.error",timeout=10000)
            assert not p.evaluate('window.fixtureSse.error'),p.evaluate('window.fixtureSse')
        assert a.evaluate('window.fixtureSse.final')==b.evaluate('window.fixtureSse.final')
        for _ in range(8):
            desktop.get_by_role('link',name='Обновить').click()
            if desktop.locator('#ops-settled').inner_text()=='1': break
            desktop.wait_for_timeout(450)
        expect(desktop.locator('#ops-settled')).to_have_text('1')
        expect(desktop.locator('#ops-active')).to_have_text('0')
        assert desktop_requests and all(m=='GET' and url==origin+'/ops' for m,url in desktop_requests),desktop_requests
        wallet=req(a,'/api/account/me')['body']
        assert wallet['balance']==110 and len(wallet['recentMatches'])==1 and wallet['recentMatches'][0]['coins']==10,wallet
        assert req(b,'/api/account/me')['status']==401
        print(json.dumps({'chromium':browser.version,'viewports':[1280,320,390],'gate':'two real browser form submissions, separate code, wrong code refused, cookie flags',
              'panel':'no overflow, no forms/scripts after login, GET only refresh, no fixture leaks','match':'same final in two Chromium clients, active→0, one +10 to signed account, guest unsigned',
              'outbox':'waiting, review and two explicit block reasons separated; settled 1'},ensure_ascii=False))
        browser.close()
finally:
    out,errors=server.communicate(input='done\n',timeout=8)
    workspace.cleanup()
if server.returncode!=0: raise RuntimeError(errors)
assert json.loads(out.strip())=={'balances':[110],'ledger':1,'attempts':[0,0,3,5],'aborted':3,'blocked':2},out
