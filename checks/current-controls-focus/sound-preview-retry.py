"""Loopback real buttons, with a simulated stalled native audio resume."""
import json
import os
from playwright.sync_api import expect, sync_playwright
from run import actor, app

ENGINE="""(() => {
 window.soundQA={played:0,resumes:0};
 const param=()=>({value:0,setValueAtTime(){},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){}});
 window.AudioContext=class {
  state='suspended';currentTime=1;destination={};
  createGain(){return {gain:param(),connect(){},disconnect(){}};}
  createOscillator(){return {frequency:param(),connect(){},disconnect(){},
   start(){soundQA.played++},stop(){}};}
  resume(){
   soundQA.resumes++;
   if(soundQA.resumes===1)return new Promise(resolve=>{soundQA.release=resolve;});
   this.state='running';return Promise.resolve();
  }
 };
})();"""

def check(browser,origin,width):
    with actor(browser,origin,width,init_script=ENGINE) as (page,events):
        page.locator('#arcade-settings summary').click()
        page.locator('#pref-music').fill('0')
        check=page.locator('#pref-sound-test')
        status=page.locator('#pref-sound-test-status')
        page.evaluate("async()=>{await Promise.all([import('/audio.js'),import('/audio-events.js')]);}")
        check.click()
        if 'загружаются' in status.inner_text():
            page.wait_for_timeout(120)
            check.click()
        expect(status).to_contain_text('Тестовый сигнал не запустился',timeout=3000)
        assert page.evaluate('[soundQA.resumes,soundQA.played]')==[1,0]
        check.click()
        expect(status).to_contain_text('Тестовый сигнал запущен.')
        assert page.evaluate('[soundQA.resumes,soundQA.played]')==[2,1]
        page.evaluate("async()=>{soundQA.release();await Promise.resolve();}")
        assert page.evaluate('[soundQA.resumes,soundQA.played]')==[2,1]
        assert not events
    return {'version':browser.version,'width':width,'nativeEngineSimulated':True,
            'freshGestureRecovered':True,'oneCueNoOldReplay':True}

if __name__=='__main__':
    with sync_playwright() as pw,app() as origin:
        for engine,env,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
            config={'executable_path':os.environ[env]} if os.getenv(env) else {}
            with getattr(pw,engine).launch(**config) as browser:
                print(json.dumps(check(browser,origin,width)),flush=True)
