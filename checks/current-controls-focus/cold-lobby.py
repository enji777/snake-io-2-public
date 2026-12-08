"""Fresh Chromium contexts on owned loopback; browser emulation, not kernel shaping."""
from contextlib import contextmanager
import hashlib
import json
import math
import os
from pathlib import Path
import re
import select
import subprocess
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright


HERE=Path(__file__).resolve().parent
BASE=HERE.parents[1]
NETWORK={'offline':False,'latency':50,'downloadThroughput':1_250_000,'uploadThroughput':625_000}
ASSETS={'/client.js':'online/public/client.js','/style.css':'online/public/style.css',
        '/shell.js':'unified/shell.js','/recovery.js':'online/public/recovery.js'}
WATCH="""(() => {
  function measure(){
    const solo=document.getElementById('solo'),quick=document.getElementById('quick');
    if(solo&&quick&&typeof solo.onclick==='function'&&typeof quick.onclick==='function'&&
       !solo.disabled&&!quick.disabled&&!document.getElementById('lobby').hidden&&
       solo.getBoundingClientRect().width>0){
      window.fixtureLobbyReadyMs=performance.now();return;
    }
    requestAnimationFrame(measure);
  }
  requestAnimationFrame(measure);
})()"""
RECORD="""() => [performance.getEntriesByType('navigation')[0], ...performance.getEntriesByType('resource')]
 .map(e=>({path:new URL(e.name).pathname, type:e.initiatorType, transfer:e.transferSize,
          encoded:e.encodedBodySize, decoded:e.decodedBodySize}))"""


@contextmanager
def app():
    proc=subprocess.Popen(['node',str(HERE/'cold-lobby-fixture.mjs')],stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    try:
        assert select.select([proc.stdout],[],[],9)[0]
        origin=json.loads(proc.stdout.readline())['origin']
        assert re.fullmatch(r'http://127\.0\.0\.1:[1-9][0-9]{1,4}',origin)
        yield origin
    finally:
        if proc.poll() is None:proc.terminate()
        _,err=proc.communicate(timeout=9)
        assert proc.returncode==0,err


@contextmanager
def fresh(browser,origin,width,emulate=True):
    context=browser.new_context(viewport={'width':width,'height':844},has_touch=width<400,
        is_mobile=width<400,service_workers='block')
    outside=[]
    def route(request):
        if request.request.url.startswith(origin+'/'):request.continue_()
        else:outside.append(urlparse(request.request.url).scheme);request.abort()
    context.route('**/*',route)
    try:
        page=context.new_page()
        cdp=context.new_cdp_session(page)
        cdp.send('Network.enable')
        cdp.send('Network.setCacheDisabled',{'cacheDisabled':True})
        if emulate:cdp.send('Network.emulateNetworkConditions',NETWORK)
        yield page
        assert outside==[]
    finally:
        context.close()


def probe(browser,origin,throttled):
    with fresh(browser,origin,1280,emulate=throttled) as page:
        page.goto(origin+'/',wait_until='load')
        return page.evaluate("""async () => {
          const at=performance.now();
          const response=await fetch('/__qa/cold-load-probe',{cache:'no-store'});
          const bytes=(await response.arrayBuffer()).byteLength;
          return [performance.now()-at,bytes];
        }""")


def cold(browser,origin,width):
    with fresh(browser,origin,width) as page:
        errors=[];page.on('pageerror',lambda _:errors.append(1))
        page.add_init_script(WATCH)
        response=page.goto(origin+'/',wait_until='domcontentloaded')
        assert response.status==200
        page.wait_for_function("() => Number.isFinite(window.fixtureLobbyReadyMs)")
        ready=page.evaluate('window.fixtureLobbyReadyMs')
        page.wait_for_load_state('networkidle')
        entries=page.evaluate(RECORD)
        paths=[row['path'] for row in entries]
        assert all(path in paths for path in ASSETS)
        assert not any(path in ('/offline','/profile','/training-lesson.js') or
                       re.search(r'\.(?:mp3|wav|ogg|aac|m4a|opus|flac)$',path,re.I) for path in paths)
        assert all(row['transfer']>0 for row in entries if row['encoded']>0)
        assert not errors
        return {'readyMs':round(ready,2),'entries':entries,
                'transferBytes':sum(row['transfer'] for row in entries),
                'encodedBodyBytes':sum(row['encoded'] for row in entries),
                'decodedBodyBytes':sum(row['decoded'] for row in entries)}


def describe(rows):
    def p(key,q):
        return sorted(row[key] for row in rows)[math.ceil(len(rows)*q)-1]
    return {'samples':len(rows),'readyP50Ms':p('readyMs',.5),'readyP95Ms':p('readyMs',.95),
            'readyMaxMs':p('readyMs',1),'transferMaxBytes':p('transferBytes',1),
            'encodedBodyMaxBytes':p('encodedBodyBytes',1),'decodedBodyMaxBytes':p('decodedBodyBytes',1)}


with app() as origin,sync_playwright() as pw:
    with pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),
                            args=['--no-proxy-server','--disable-dev-shm-usage']) as browser:
        base=probe(browser,origin,False);shaped=probe(browser,origin,True)
        assert base[1]==shaped[1]==256*1024 and shaped[0]-base[0]>=160,(base,shaped)
        results={390:[],1280:[]}
        for i in range(30):
            for width in ((390,1280) if i%2==0 else (1280,390)):
                results[width].append(cold(browser,origin,width))
        for width in results:
            with fresh(browser,origin,width) as page:
                page.goto(origin+'/',wait_until='load')
                for urlp,file in ASSETS.items():
                    r=page.request.get(origin+urlp)
                    assert r.ok and hashlib.sha256(r.body()).digest()==hashlib.sha256((BASE/file).read_bytes()).digest()
                button=page.locator('#solo')
                button.tap() if width==390 else button.click()
                expect(page.locator('#status')).to_have_text('В сети')
        print(json.dumps({'chromium':browser.version,'networkEmulation':NETWORK,
          'calibrationProbe':{'bytes':base[1],'unthrottledMs':round(base[0],2),'emulatedMs':round(shaped[0],2)},
          'scope':'loopback, fresh no-cache browser contexts; CDP emulation; not hosted or device qualification',
          'summary':{width:describe(rows) for width,rows in results.items()},'samples':results},
          separators=(',',':')))
