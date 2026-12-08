from contextlib import contextmanager
import json,os,re,select,subprocess
from pathlib import Path
from playwright.sync_api import expect,sync_playwright
here=Path(__file__).resolve().parents[2]

@contextmanager
def app(enabled):
    env={**os.environ,'PORT':'0','SNAKE_NO_OPEN':'1'}
    env={k:v for k,v in env.items() if not k.startswith('SNAKE_LOCAL_')}
    if enabled:env['SNAKE_LOCAL_STATIC_GZIP']='1'
    p=subprocess.Popen(['node',str(here/'launcher.mjs')],stdin=subprocess.DEVNULL,
      stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=env,text=False)
    buffer=b''
    try:
        for i in range(10):
            assert select.select([p.stdout],[],[],3)[0]
            buffer+=os.read(p.stdout.fileno(),4096)
            match=re.search(rb'http://127\.0\.0\.1:[0-9]+',buffer)
            if match:break
        else:raise AssertionError('no local URL')
        yield match[0].decode()
    finally:
        if p.poll() is None:p.terminate()
        out,err=p.communicate(timeout=9)
        assert p.returncode==0,err.decode()
        assert ('скрипты и стили передаются с gzip'.encode() in buffer+out)==enabled

def probe(browser,origin,width,enabled,join=False):
    with browser.new_context(viewport=dict(width=width,height=840),has_touch=True,is_mobile=True,service_workers='block') as context:
        context.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
        p=context.new_page()
        with p.expect_response(lambda r:r.url==origin+'/client.js') as js:
            home=p.goto(origin+'/',wait_until='domcontentloaded')
        assert js.value.status==200
        assert js.value.headers.get('content-encoding')==('gzip' if enabled else None),js.value.headers
        assert home.headers.get('content-encoding') is None
        expect(p.locator('#lobby')).to_be_visible()
        expect(p.locator('#quick')).to_be_enabled()
        if join:
            with p.expect_response(lambda r:r.url==origin+'/room' and r.request.method=='POST') as admitted:
                p.locator('#quick').tap()
            assert admitted.value.status==201
            expect(p.locator('#status')).to_have_text('В сети')
        return dict(width=width,engine=browser.version,enabled=enabled,quickJoined=join,bytes=int(js.value.headers.get('content-length','0')))

with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM'],args=['--no-proxy-server','--disable-dev-shm-usage']) as chromium,    pw.webkit.launch(executable_path=os.environ['WEBKIT']) as webkit:
    rows=[]
    for enabled in (False,True,False):
        with app(enabled) as origin:
            rows.append(probe(chromium,origin,320,enabled,enabled))
            rows.append(probe(webkit,origin,390,enabled,enabled))
    print(json.dumps(rows))
