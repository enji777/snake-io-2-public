"""Loopback-only real browser proof of Classic copy transfer and latest intent."""
import json
import os
from pathlib import Path
import select
import subprocess
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[2]
NODE = """import {makeUnifiedServer} from './server.mjs';
 const app=makeUnifiedServer({dbPath:':memory:'});
 app.listen(0,'127.0.0.1',()=>console.log(app.address().port));
 process.on('SIGTERM',async()=>{await app.stop();process.exit(0)});"""
# Delay only the two named reads in this disposable browser, not the product.
HOLD = """if (location.pathname==='/offline') {
 const read = Blob.prototype.text;
 window.finishCopy={};
 File.prototype.text=function(){
  if(!['late.json','stale.json'].includes(this.name))return read.call(this);
  const bytes=read.call(this);
  return new Promise((ok,fail)=>{window.finishCopy[this.name]={ok:()=>bytes.then(ok,fail),fail:()=>fail(Error('fixture_read_failed'))}});
 };
}"""

def check(browser, width, touch, source, target, scratch):
    ctx = browser.new_context(viewport={'width': width, 'height': 850},
                              is_mobile=touch, has_touch=touch, accept_downloads=True)
    ctx.add_init_script(HOLD)
    ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith((source+'/',target+'/')) else r.abort())
    page = ctx.new_page()
    page.set_default_timeout(7000)
    blocked_blob = []
    page.on('console', lambda m: blocked_blob.append(True) if m.type=='error' and 'blob:' in m.text and 'frame-src' in m.text else None)
    errors, writes = [], []
    page.on('pageerror', lambda e: errors.append(type(e).__name__))
    page.on('request', lambda r: writes.append(r.method) if r.method not in ('GET','HEAD') else None)
    def act(loc):
        loc.tap() if touch else loc.click()
    def open_copy(origin):
        page.goto(origin+'/')
        act(page.locator('#shell-classic-button'))
        f = page.frame_locator('#shell-classic-frame')
        act(f.locator('#classic-transfer>summary'))
        return f
    def saved(f):
        return f.locator('body').evaluate("()=>JSON.parse(localStorage.getItem('io-save'))")
    def envelope(payload, name):
        return {'name':name,'mimeType':'application/json','buffer':json.dumps(payload).encode()}
    f = open_copy(source)
    f.locator('body').evaluate("""()=>{const s=JSON.parse(localStorage.getItem('io-save'));
        s.c=137;s.b=321;localStorage.setItem('io-save',JSON.stringify(s));location.reload()}""")
    act(f.locator('#classic-transfer>summary'))
    with page.expect_download(timeout=9000) as grab:
        act(f.locator('#classic-export'))
        expect(f.locator('#classic-status')).to_have_text('Копия классики подготовлена к скачиванию.',timeout=4000)
    assert grab.value.suggested_filename=='snake-io-classic-v1.json'
    file = scratch/('from-'+str(width)+'.json')
    grab.value.save_as(file)
    original = json.loads(file.read_text())
    assert original['save']['c']==137 and original['save']['b']==321
    f = open_copy(target)
    prior = saved(f)
    assert prior['c']!=137 and prior['b']!=321
    text=f.locator('#classic-text')
    status=f.locator('#classic-status')
    picker=f.locator('#classic-file')
    apply=f.locator('#classic-apply')
    f.locator('body').evaluate("()=>window.finishCopy={}")
    picker.set_input_files(envelope({**original, 'save':{**original['save'],'c':418}},'late.json'))
    expect(status).to_have_text('Читаю копию классики…')
    picker.set_input_files(str(file))
    expect(status).to_contain_text('137 монет')
    f.locator('body').evaluate("async()=>{await finishCopy['late.json'].ok();await new Promise(r=>setTimeout(r,0))}")
    expect(status).to_contain_text('137 монет')
    updated = {**original, 'save':{**original['save'],'c':229,'b':789}}
    typed=json.dumps(updated)
    picker.set_input_files(envelope(original,'stale.json'))
    text.fill(typed)
    act(f.locator('#classic-preview'))
    expect(status).to_contain_text('229 монет')
    f.locator('body').evaluate("async()=>{finishCopy['stale.json'].fail();await new Promise(r=>setTimeout(r,0))}")
    expect(text).to_have_value(typed)
    expect(status).to_contain_text('229 монет')
    expect(apply).to_be_enabled()
    assert saved(f)==prior
    act(apply)
    expect(f.locator('#classic-transfer')).not_to_have_attribute('open','',timeout=8000)
    assert saved(f)['c']==229 and saved(f)['b']==789
    act(f.locator('#classic-transfer>summary'))
    act(f.locator('#classic-previous'))
    assert json.loads(text.input_value())['save']==prior
    assert not errors and not writes and not blocked_blob,(errors,writes,blocked_blob)
    ctx.close()
    return {'version':browser.version,'width':width,'touch':touch,'differentOrigin':True,
            'realDownload':True,'filePicker':True,'lateReadIgnored':True,'lateFailureIgnored':True,
            'requiresApply':True,'previousCopyExact':True,'networkWrites':0,'pageErrors':0,'blobFramePolicyErrors':0}

def main():
    children=[]
    try:
        urls=[]
        for _ in range(2):
            c=subprocess.Popen(['node','--disable-warning=ExperimentalWarning','--input-type=module','-e',NODE],
                cwd=ROOT,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
            children.append(c)
            if not select.select([c.stdout],[],[],10)[0]:raise RuntimeError('fixture_not_ready')
            urls.append('http://127.0.0.1:'+str(int(c.stdout.readline().strip())))
        with TemporaryDirectory() as td, sync_playwright() as pw:
            results=[]
            for kind,width in [('chromium',390),('webkit',1280)]:
                options={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
                browser=getattr(pw,kind).launch(**options)
                try:results.append(check(browser,width,width==390,*urls,Path(td)))
                finally:browser.close()
            print(json.dumps(results),flush=True)
    finally:
        for c in children:
            c.terminate()
            c.wait(timeout=10)
            assert c.returncode==0,c.stderr.read()

if __name__=='__main__':main()
