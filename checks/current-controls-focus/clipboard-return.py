"""Loopback: delayed clipboard results from a hidden view must stay retired."""
import importlib.util
import json
import os
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from run import actor, app, join

loader=importlib.util.spec_from_file_location('frame_stalls',Path(__file__).with_name('frame-stalls-report.py'))
support=importlib.util.module_from_spec(loader)
loader.loader.exec_module(support)

WRAP="""() => {
 const probe=window.copyProbe={calls:[],promises:[]};
 Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText(value){
   probe.calls.push(value);
   return new Promise((resolve,reject)=>probe.promises.push({resolve,reject}));
 }}});
}"""

def park(page,event):
    page.evaluate('''type=>{
      if(type==='pagehide'){
        dispatchEvent(new PageTransitionEvent(type,{persisted:true}));
        dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
      }else{
        Object.defineProperty(document,'hidden',{value:true,configurable:true});
        document.dispatchEvent(new Event(type));
        delete document.hidden;
        document.dispatchEvent(new Event(type));
      }
    }''',event)

def finish(page,index,ok):
    page.evaluate('''async ([i,ok])=>{
      const p=window.copyProbe.promises[i];
      if(ok)p.resolve();else p.reject(new Error('synthetic clipboard refusal'));
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    }''',[index,ok])

def witness(browser,origin,width):
    with actor(browser,origin,width,touch=True) as (p,events):
        room=join(p,'ClipboardReturnHost')
        p.evaluate(WRAP)
        share=p.locator('#share');status=p.locator('#invite-status')
        for i,event in enumerate(['visibilitychange','pagehide']):
            share.press('Enter')
            p.wait_for_function('n=>copyProbe.calls.length===n',arg=i+1)
            park(p,event)
            finish(p,i,i==1)
            expect(status).to_be_empty()
            expect(p.locator('#invite-fallback')).to_be_hidden()
            expect(share).to_be_focused()
        share.press('Enter')
        p.wait_for_function('()=>copyProbe.calls.length===3')
        finish(p,2,True)
        expect(status).to_have_text('Ссылка скопирована.')
        assert p.evaluate("r=>copyProbe.calls.every(url=>new URL(url).search==='?room='+r)",room)
        p.evaluate("r=>{window.qaControlsExpectedClosedStreams=new Set(['/room/'+r+'/stream'])}",room)
        p.locator('#leave').press('Enter')
        expect(p.locator('#lobby')).to_be_visible()
        p.locator('#arcade-settings summary').press('Enter')
        with p.expect_response(lambda r:r.url==origin+'/room' and r.request.method=='POST') as admitted:
            p.locator('#open-measured-training').press('Enter')
        assert admitted.value.status==201
        training=admitted.value.json()['room']
        expect(p.locator('#status')).to_have_text('В сети')
        p.wait_for_function("r=>JSON.parse(sessionStorage.getItem('snake.resume.v1'))?.room===r&&qaControls.frame?.phase==='waiting'",arg=training)
        start=p.locator('#round-start')
        expect(start).to_be_enabled()
        with p.expect_response(lambda r:r.url==origin+'/room/'+training+'/start-round' and r.request.method=='POST',timeout=6500) as result:
            start.click()
        assert result.value.status==200,result.value.text()
        p.wait_for_function("()=>qaControls.frame?.phase==='active'&&qaControls.frame.self?.alive",timeout=6000)
        detail=p.locator('#frame-detail')
        support.avoid_walls(p,lambda:detail.get_attribute('data-timing-windows')=='1',duration=7)
        p.evaluate("()=>window.qaControlsExpectedClosedStreams.add('/room/'+JSON.parse(sessionStorage.getItem('snake.resume.v1')).room+'/stream')")
        p.locator('#leave').press('Enter')
        expect(p.locator('#lobby')).to_be_visible()
        copy=p.locator('#frame-report-copy');feedback=p.locator('#frame-report-feedback')
        expect(copy).to_be_visible()
        for i,event in enumerate(['visibilitychange','pagehide'],start=3):
            copy.press('Enter')
            p.wait_for_function('n=>copyProbe.calls.length===n',arg=i+1)
            park(p,event)
            finish(p,i,i==4)
            expect(feedback).to_be_empty()
            expect(copy).to_be_focused()
        copy.press('Enter')
        p.wait_for_function('()=>copyProbe.calls.length===6')
        finish(p,5,True)
        expect(feedback).to_have_text('Замер скопирован.')
        assert p.evaluate("text=>copyProbe.calls.slice(3).every(value=>value===text)",p.locator('#frame-report').input_value())
        print(json.dumps(dict(engine=browser.browser_type.name,width=width,
             noStaleFeedback=True,noAutomaticCopy=True,focusPreserved=True)),flush=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        for engine,width,exe in [('chromium',320,os.environ['CHROMIUM']),('webkit',390,os.environ['QA_WEBKIT'])]:
            with getattr(pw,engine).launch(executable_path=exe) as browser,app('training-window-fixture.mjs') as origin:
                witness(browser,origin,width)
