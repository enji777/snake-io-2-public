"""QA-16/22 supplement: paired, seeded, disposable old-vs-current measurements."""
import hashlib
import json
import math
import os
from pathlib import Path
import re
import select
import subprocess
from contextlib import contextmanager
from playwright.sync_api import expect, sync_playwright

HERE=Path(__file__).resolve().parent
OBSERVE=(HERE/'compare-observe.js').read_text()
ASSETS={
 '/client.js':'online/public/client.js','/motion.js':'online/public/motion.js',
 '/visual.js':'online/public/visual.js','/style.css':'online/public/style.css'
}
SEED=22884411
SCHEDULE=[('prior','night'),('candidate','night'),('candidate','night'),('prior','night'),
          ('candidate','ice'),('prior','ice'),('prior','ice'),('candidate','ice')]

def sha(data):return hashlib.sha256(data).hexdigest()

def verified(path_var,expected_var):
    root=Path(os.environ[path_var]).resolve(strict=True)
    manifest=(root/'CHECKSUMS.sha256').read_bytes()
    assert sha(manifest)==os.environ[expected_var] and len(manifest)<250000
    items={}
    for line in manifest.decode().splitlines():
        match=re.fullmatch(r'([a-f0-9]{64})  ([a-zA-Z0-9._/-]+)',line)
        assert match and len(items)<1000
        checksum,name=match.groups()
        assert name not in items and '..' not in name.split('/') and not name.startswith('/')
        entry=root/name
        assert entry.resolve().is_relative_to(root) and entry.is_file()
        assert sha(entry.read_bytes())==checksum,name
        items[name]=checksum
    assert all(name in items for name in (*ASSETS.values(),'server.mjs','online/server.mjs','online/rng.mjs'))
    return root,items,sha(manifest)

@contextmanager
def app(verified_source):
    root,files,_=verified_source
    child=subprocess.Popen(['node',str(HERE/'compare-fixture.mjs'),str(root),files['online/rng.mjs'],str(SEED)],
                           stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    try:
        assert select.select([child.stdout],[],[],9)[0]
        line=child.stdout.readline()
        if not line:raise RuntimeError(child.stderr.read())
        origin=json.loads(line)['origin']
        assert re.fullmatch(r'http://127\.0\.0\.1:[1-9][0-9]{0,4}',origin)
        yield origin
    finally:
        if child.poll() is None:child.terminate()
        _,err=child.communicate(timeout=9)
        assert child.returncode==0,err

def summary(xs):
    assert xs and all(math.isfinite(x) and x>=0 for x in xs)
    xs=sorted(xs)
    def pct(p):return round(xs[max(0,math.ceil(p*len(xs))-1)],3)
    return {'n':len(xs),'p50':pct(.5),'p95':pct(.95),'p99':pct(.99),'max':pct(1)}

def one(browser,source,arena):
    with app(source) as origin:
        ctx=browser.new_context(viewport={'width':1366,'height':768},device_scale_factor=1,service_workers='block')
        ctx.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
        ctx.add_init_script(OBSERVE)
        p=ctx.new_page();errors=[]
        p.on('pageerror',lambda _:errors.append(1))
        try:
            assert p.goto(origin+'/',wait_until='domcontentloaded').ok
            for path,file in ASSETS.items():
                res=p.request.get(origin+path)
                assert res.ok and sha(res.body())==source[1][file],file
            p.locator('input[name=nick]').fill('BenchmarkGuest')
            p.locator('#room-mode').select_option('timed')
            p.locator('select[name=arena]').select_option(arena)
            p.locator('#submit').click()
            expect(p.locator('#status')).to_have_text('В сети')
            with p.expect_response(lambda r:r.url.endswith('/start-round')) as reply:
                p.locator('#round-start').click()
            assert reply.value.status==200
            p.wait_for_function("()=>BuildCompare.initial && BuildCompare.trace?.phase==='active'")
            start=p.evaluate('BuildCompare.initial')
            assert start['world']=={'width':1024,'height':704} and start['foods']==35
            p.locator('#board').focus();p.evaluate('BuildCompare.start()')
            # Same genuine keyboard input schedule, not direct HTTP. Short
            # rectangular turns avoid crossing arena boundaries at normal speed.
            for i in range(20):
                direction=['ArrowRight','ArrowDown','ArrowLeft','ArrowUp'][i%4]
                boost=i%2==0
                p.keyboard.down(direction)
                if boost:p.keyboard.down('Space')
                p.wait_for_timeout(145)
                if boost:p.keyboard.up('Space')
                p.keyboard.up(direction)
                p.wait_for_timeout(75)
            p.wait_for_function('()=>BuildCompare.run.done')
            run=p.evaluate("""()=>{const r=BuildCompare.run;
              return {raf:r.raf,ack:r.ack,snapshotGaps:r.snapshotGaps,tickSkips:r.tickSkips,
                lostActive:r.lostActive,errors:BuildCompare.errors};}""")
            assert not errors and not run['errors'] and not run['lostActive'], (errors,run['errors'],run['lostActive'])
            assert len(run['raf'])>=250 and len(run['snapshotGaps'])>=110 and len(run['ack'])>=16,(
                len(run['raf']),len(run['snapshotGaps']),len(run['ack']))
            return start,run
        finally:
            p.evaluate('BuildCompare.closing=true')
            ctx.close()

roots={label:verified(prefix+'_ROOT',prefix+'_MANIFEST_SHA') for label,prefix in
       [('prior','PRIOR'),('candidate','CANDIDATE')]}
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),headless=True,
                               args=['--no-proxy-server','--disable-dev-shm-usage'])
    version=browser.version
    anchor={};rows=[]
    for label,arena in SCHEDULE:
        initial,raw=one(browser,roots[label],arena)
        assert anchor.setdefault(arena,initial)==initial,(arena,anchor[arena],initial)
        rows.append({'build':label,'arena':arena,'raw':raw})
    browser.close()
stats={}
for label in roots:
    stats[label]={}
    for arena in anchor:
        records=[item['raw'] for item in rows if item['build']==label and item['arena']==arena]
        assert len(records)==2
        stat={key:summary([x for row in records for x in row[key]]) for key in ('raf','ack','snapshotGaps')}
        stat['p95ByTrial']={key:[summary(row[key])['p95'] for row in records] for key in ('raf','ack','snapshotGaps')}
        stat['tickSkips']=sum(row['tickSkips'] for row in records)
        stats[label][arena]=stat
print(json.dumps({'chromium':version,'viewport':[1366,768],'seed':SEED,'windowMs':5000,
                  'inputs':'trusted desktop keys; control fetch start to exact acknowledged SSE receive',
                  'manifest':{label:val[2] for label,val in roots.items()},
                  'stats':stats,'rows':rows},separators=(',',':')))
