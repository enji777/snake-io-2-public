"""Loopback: never imply server confirmed a Quick cancellation from an incomplete reply."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app

def check(browser,root,baseline):
    rows=[]
    for mask in (True,False):
        with actor(browser,root,390) as (p,events):
            p.locator('#quick').click()
            expect(p.locator('#status')).to_have_text('В сети')
            expect(p.locator('#leave')).to_have_text('Отменить поиск')
            room=p.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1')).room")
            p.evaluate("r=>{window.qaControlsExpectedClosedStreams=new Set(['/room/'+r+'/stream']);}",room)
            path=root+'/room/'+room+'/leave'
            if mask:
                p.route(path,lambda route:route.fulfill(status=200,json={}))
            p.locator('#leave').click()
            expect(p.locator('#lobby')).to_be_visible()
            cue=p.locator('#lobby-status')
            if mask and not baseline:
                expect(cue).to_contain_text('Сервер не подтвердил отмену поиска')
            else:expect(cue).to_be_empty()
            assert p.evaluate("sessionStorage.getItem('snake.resume.v1')")==None
            assert events==['room','leave'],events
            rows.append({'masked':mask,'manualExit':True,'posts':events.count('leave'),'notice':cue.inner_text()})
    return rows

# Hold only the acknowledgement. The real server still receives one /leave.
HOLD="""()=>{
 const raw=window.fetch;
 window.quickCancelFixture={attempts:0,queue:[]};
 window.fetch=(input,init)=>{
  if(typeof input!=='string'||!input.endsWith('/leave'))return raw(input,init);
  const fixture=window.quickCancelFixture;fixture.attempts++;
  return raw(input,init).then(()=>new Promise(resolve=>{
   fixture.queue.push(()=>resolve(new Response('{}',{status:503})));
  }));
 };
}"""

def delayed(browser,origin,width):
    with actor(browser,origin,width) as (p,events):
        p.evaluate(HOLD)
        lobby=p.locator('#lobby')
        cue=p.locator('#lobby-status')
        game=p.locator('#game')
        def search():
            p.locator('#quick').click()
            expect(p.locator('#status')).to_have_text('В сети')
            expect(p.locator('#leave')).to_have_text('Отменить поиск')
            room=p.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1')).room")
            p.evaluate("""r=>{window.qaControlsExpectedClosedStreams??=new Set();
                window.qaControlsExpectedClosedStreams.add('/room/'+r+'/stream');}""",room)
            return room
        search()
        p.locator('#leave').click()
        expect(lobby).to_be_visible(timeout=900)
        expect(cue).to_be_empty()
        assert p.evaluate("sessionStorage.getItem('snake.resume.v1')")==None
        p.wait_for_function('quickCancelFixture.queue.length===1')
        p.evaluate("quickCancelFixture.queue.shift()()")
        expect(cue).to_contain_text('Сервер не подтвердил отмену поиска')

        old=search()
        p.locator('#leave').click()
        expect(lobby).to_be_visible(timeout=900)
        p.wait_for_function('quickCancelFixture.queue.length===1')
        assert search()!=old
        newer_message=cue.text_content()
        p.evaluate("async()=>{quickCancelFixture.queue.shift()();await new Promise(r=>setTimeout(r,25));}")
        expect(game).to_be_visible()
        expect(p.locator('#status')).to_have_text('В сети')
        expect(cue).to_have_text(newer_message)

        p.evaluate("Object.defineProperty(navigator,'onLine',{value:false,configurable:true})")
        p.locator('#leave').click()
        expect(lobby).to_be_visible(timeout=900)
        expect(cue).to_contain_text('запрос на отмену поиска не отправлен')
        p.evaluate("delete navigator.onLine")
        assert p.evaluate('quickCancelFixture.attempts')==2
        assert events==['room','leave','room','leave','room'],events
    return {'version':browser.version,'width':width,'instantCancel':True,'lateReplyScoped':True,'offlineNoPost':True}

if __name__=='__main__':
    with sync_playwright() as pw,app() as root:
        with pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser:
            baseline=os.getenv('QA_BASELINE')=='1'
            print(json.dumps(check(browser,root,baseline),ensure_ascii=False),flush=True)
            if not baseline:print(json.dumps(delayed(browser,root,320)),flush=True)
        if os.getenv('QA_WEBKIT') and not baseline:
            with pw.webkit.launch(executable_path=os.environ['QA_WEBKIT']) as browser:
                print(json.dumps(delayed(browser,root,390)),flush=True)
