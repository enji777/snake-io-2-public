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
def app(candidate):
    proc=subprocess.Popen(['node',str(HERE/'serve.mjs'),candidate],stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    try:
        assert select.select([proc.stdout],[],[],9)[0]
        origin='http://127.0.0.1:'+str(json.loads(proc.stdout.readline())['port'])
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


def cold(browser,origin,width):
    with fresh(browser,origin,width) as page:
        errors=[];page.on('pageerror',lambda _:errors.append(1))
        gate=page.context.request.post(origin+'/access',form={'code':'synthetic-cutover-fixture-code'},max_redirects=0)
        assert gate.status==303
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



with app('off') as base, app('on') as compressed, sync_playwright() as pw:
    with pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),
                            args=['--no-proxy-server','--disable-dev-shm-usage']) as browser:
        rows={'plain':[],'gzip':[]}
        for rep in range(3):
            ordered=[('plain',base),('gzip',compressed)]
            if rep%2:ordered.reverse()
            for label,origin in ordered:
                rows[label].append(cold(browser,origin,390))
        with fresh(browser,compressed,390) as page:
            gate=page.context.request.post(compressed+'/access',form={'code':'synthetic-cutover-fixture-code'},max_redirects=0)
            assert gate.status==303
            page.goto(compressed+'/',wait_until='domcontentloaded')
            expect(page.locator('#lobby')).to_be_visible()
            with page.expect_response(lambda r:r.url==compressed+'/room' and r.request.method=='POST') as admitted, page.expect_response(lambda r:r.url.endswith('/stream')) as stream:
                page.locator('#quick').tap()
            assert admitted.value.status==201
            assert stream.value.headers['content-type'].startswith('text/event-stream')
            assert 'content-encoding' not in stream.value.headers
            expect(page.locator('#status')).to_have_text('В сети')
        assert rows['gzip'][0]['encodedBodyBytes']<rows['plain'][0]['encodedBodyBytes']*.65
        assert rows['gzip'][0]['decodedBodyBytes']==rows['plain'][0]['decodedBodyBytes']
        print(json.dumps({'chromium':browser.version,'width':390,'network':NETWORK,'joinedQuick':True,'sseUnchanged':True,
            'variants':{k:describe(v) for k,v in rows.items()},
            'readyMs':{k:[a['readyMs'] for a in v] for k,v in rows.items()}}))
