from pathlib import Path
from subprocess import Popen, PIPE, run
import os
import tempfile
import json
from playwright.sync_api import sync_playwright, expect
fixture_path=Path(__file__).with_name("fixture.mjs").resolve()

workspace=tempfile.TemporaryDirectory(prefix="ops-browser-fixture-")
os.chdir(workspace.name)
run(["openssl","req","-x509","-newkey","rsa:2048","-sha256","-nodes","-days","1","-subj","/CN=Disposable Browser Test",
     "-addext","subjectAltName=IP:127.0.0.1","-keyout","key.pem","-out","cert.pem"],capture_output=True,check=True)
server=Popen(["node",str(fixture_path),"--owned-native-profile-block"],stdin=PIPE,stdout=PIPE,stderr=PIPE,text=True)
try:
    origin=server.stdout.readline().strip()
    if not origin.startswith("https://127.0.0.1:"):
        raise RuntimeError(server.communicate(timeout=5))
    with sync_playwright() as pw:
        browser=pw.chromium.launch(headless=True,executable_path=os.environ.get("CHROMIUM"),args=["--disable-dev-shm-usage"])
        def newpage(width=1280):
            return browser.new_context(viewport={"width":width,"height":800 if width==1280 else 680},
                                    has_touch=width<400, is_mobile=width<400, ignore_https_errors=True).new_page()
        def visit(p,path): return p.goto(origin+path,wait_until="domcontentloaded")
        def sign(p):
            visit(p,'/')
            p.locator('#code').fill('owned-browser-fixture-game')
            p.get_by_role('button',name='Войти в игру').click()
            assert p.context.cookies()[0]['name']=='snake_staging'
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
        assert req(a,base+'/start-round',{},aroom['token'])['status']==200
        for p in (a,b):
            p.wait_for_function("() => window.fixtureSse.final || window.fixtureSse.error",timeout=10000)
            assert not p.evaluate('window.fixtureSse.error'),p.evaluate('window.fixtureSse')
        assert a.evaluate('window.fixtureSse.final')==b.evaluate('window.fixtureSse.final')
        profile=a.context.new_page();profile.set_viewport_size({"width":390,"height":680})
        profile.goto(origin+'/profile',wait_until='domcontentloaded')
        expect(profile.locator('#match-status-rows')).to_contain_text('Награда на проверке')
        expect(profile.locator('#balance')).to_contain_text('100')
        assert 'повторит попытку' not in profile.locator('#match-status-rows').inner_text()
        assert 'invariant_review' not in profile.locator('#match-status-rows').inner_text()
        guest=b.context.new_page();guest.goto(origin+'/profile')
        expect(guest.locator('#match-status-panel')).not_to_be_visible()
        assert req(b,'/api/account/me')['status']==401
        before=req(a,'/api/account/me')['body']
        assert len(before['pendingMatches'])==1 and before['pendingMatches'][0]['payoutBlocked'] is True
        assert 'payoutDelayed' not in before['pendingMatches'][0] and before['balance']==100
        server.stdin.write('release\n');server.stdin.flush()
        assert json.loads(server.stdout.readline())=={'wallets':[100],'cleared':1}
        expect(profile.locator('#balance')).to_contain_text('110',timeout=12000)
        expect(profile.locator('#match-status-panel')).not_to_be_visible()
        after=req(a,'/api/account/me')['body']
        assert after['pendingMatches']==[] and len(after['recentMatches'])==1 and after['recentMatches'][0]['coins']==10
        assert a.evaluate('window.fixtureSse.final')==b.evaluate('window.fixtureSse.final')
        print(json.dumps({'chromium':browser.version,'paidMatch':True,'ownerSawReview':True,'guestSawNone':True,
                          'unchangedVisibleFinal':True,'ownerWallet':[100,110],'blockClearedByOwnedFixture':True}))
        browser.close()
finally:
    out,errors=server.communicate(input='stop\n',timeout=10)
    workspace.cleanup()
if server.returncode!=0: raise RuntimeError(errors)
assert json.loads(out.strip())=={'balances':[110],'ledger':1},out
