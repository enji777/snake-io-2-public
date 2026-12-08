"""Actual Chromium preferences feedback; storage faults injected only into the local fixture."""
from pathlib import Path
import json
import os
import select
import subprocess
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[2]
JS="""import {makeUnifiedServer} from './server.mjs';
 const app=makeUnifiedServer({dbPath:':memory:'});
 app.listen(0,'127.0.0.1',()=>console.log(app.address().port));
 process.once('SIGTERM',()=>void app.stop());"""
proc=subprocess.Popen(['node','--disable-warning=ExperimentalWarning','--input-type=module','-e',JS],cwd=ROOT,stdout=subprocess.PIPE,text=True)
try:
    if not select.select([proc.stdout],[],[],8)[0]:raise RuntimeError('fixture_not_ready')
    origin='http://127.0.0.1:'+str(int(proc.stdout.readline()))
    result=[]
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'))
        for mode in ('normal','malformed','readDenied','writeDenied'):
            ctx=browser.new_context(viewport={'width':390,'height':844},has_touch=True,is_mobile=True,reduced_motion='no-preference')
            page=ctx.new_page()
            errors=[];sends=[]
            page.on('pageerror',lambda e:errors.append(type(e).__name__))
            page.on('request',lambda r:sends.append(r.method) if r.url.endswith('/room') else None)
            mode_literal=json.dumps(mode)
            page.add_init_script("""(() => {
              const mode="""+mode_literal+""";
              let state=mode, get=Storage.prototype.getItem, set=Storage.prototype.setItem;
              const prefs='snake.preferences.v1',audio='snake.audio.v1';
              if(mode==='malformed'&&!sessionStorage.getItem('prefs-qa-corruption-applied')){sessionStorage.setItem('prefs-qa-corruption-applied','yes');set.call(localStorage,prefs,'{broken');set.call(localStorage,audio,'{broken');}
              Object.defineProperty(window,'unblockPrefsQa',{value:()=>state='normal'});
              Storage.prototype.getItem=function(key){
                if(state==='readDenied'&&(key===prefs||key===audio))throw new DOMException('fixture denied','SecurityError');
                return get.call(this,key);
              };
              Storage.prototype.setItem=function(key,value){
                if(state==='writeDenied'&&(key===prefs||key===audio))throw new DOMException('fixture denied','QuotaExceededError');
                return set.call(this,key,value);
              };
            })();""")
            ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
            def reopen():
                page.goto(origin)
                page.locator('details.game-options summary').tap()
                return page.locator('#settings-storage-status')
            notice=reopen()
            if mode=='readDenied':expect(notice).to_be_visible()
            else:expect(notice).to_be_hidden()
            reduce=page.locator('#pref-reduce')
            mute=page.locator('#pref-mute')
            expect(reduce).not_to_be_checked()
            expect(mute).not_to_be_checked()
            reduce.tap();mute.tap()
            expect(reduce).to_be_checked();expect(mute).to_be_checked()
            assert page.evaluate("document.documentElement.hasAttribute('data-snake-quiet')")
            if mode in ('readDenied','writeDenied'):
                expect(notice).to_be_visible()
                expect(notice).to_contain_text('могут сброситься')
            else:expect(notice).to_be_hidden()
            notice=reopen()
            if mode in ('normal','malformed'):
                expect(reduce).to_be_checked();expect(mute).to_be_checked()
            else:
                expect(reduce).not_to_be_checked();expect(mute).not_to_be_checked()
            if mode=='writeDenied':
                reduce.tap()
                expect(notice).to_be_visible()
                page.evaluate('unblockPrefsQa()')
                reduce.tap()
                expect(notice).to_be_hidden()
            assert not errors and not sends,(errors,sends)
            result.append(mode)
            ctx.close()
        print(json.dumps({'chromium':browser.version,'cases':result,'normalPersisted':True,'malformedRecovered':True,
          'blockedStillUsableInMemory':True,'blockedWarningWasHonest':True,'retryWriteClearsWarning':True,'roomAdmissions':0,'browserErrors':0}),flush=True)
        browser.close()
finally:
    proc.terminate();assert proc.wait(timeout=8)==0
