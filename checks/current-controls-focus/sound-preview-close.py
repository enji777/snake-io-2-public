"""Loopback Chromium with delayed AudioContext: closing settings cancels the demo only."""
import json
import os

from playwright.sync_api import expect, sync_playwright
from run import actor, app


with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app() as origin:
    with actor(browser,origin,390) as (page,writes):
        page.add_init_script("""(() => {
          window.soundQA={played:0,resumes:0};
          const param=()=>({value:0,setValueAtTime(){},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){}});
          window.AudioContext=class {
            state='suspended';currentTime=1;destination={};
            createGain(){return {gain:param(),connect(){},disconnect(){}};}
            createOscillator(){return {frequency:param(),connect(){},disconnect(){},
              start(){soundQA.played++},stop(){}};}
            resume(){
              soundQA.resumes++;
              return new Promise(resolve=>{soundQA.release=()=>{this.state='running';resolve();};});
            }
          };
        })();""")
        page.reload(wait_until='domcontentloaded')
        settings=page.locator('#arcade-settings')
        summary=settings.locator('summary')
        summary.click()
        page.locator('#pref-music').fill('0')
        check=page.locator('#pref-sound-test')
        status=page.locator('#pref-sound-test-status')
        # The optional modules arrive asynchronously; before they load the
        # button can legitimately say it is still loading. Retry only then.
        check.click()
        if 'загружаются' in status.inner_text():
            page.wait_for_timeout(120)
            check.click()
        expect(status).to_have_text('Проверяю звук…')
        summary.press('Enter')
        expect(settings).not_to_have_attribute('open','')
        page.evaluate('soundQA.release()')
        expect(status).to_be_empty()
        assert page.evaluate('soundQA.played')==0
        summary.press('Enter')
        expect(status).to_be_empty()
        check.click()
        expect(status).to_contain_text('Тестовый сигнал запущен.')
        assert page.evaluate('[soundQA.resumes,soundQA.played]')==[1,1]
        assert not writes
        print(json.dumps({'closedPreviewDidNotPlay':True,'freshPreviewPlayedOnce':True,'engineSimulated':True}),flush=True)
