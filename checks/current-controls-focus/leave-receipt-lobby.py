"""Loopback: fast exit, failed receipt, stale receipt fenced and no replay."""
import os
import json
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright
from run import actor, app, join

WRAP="""()=>{
 const raw=window.fetch;
 window.leaveFixture={held:null,attempts:0};
 window.fetch=(input,init)=>{
  const fixture=window.leaveFixture;
  if(typeof input!=='string'||!input.endsWith('/leave'))return raw(input,init);
  fixture.attempts++;
  if(!fixture.hold)return raw(input,init);
  return new Promise(resolve=>{fixture.held=()=>{fixture.done=true;resolve(new Response('{}',{status:503}));};});
 };
}"""

def scenario(browser,origin,width):
    with actor(browser,origin,width,touch=True) as (page,events):
        page.evaluate(WRAP)
        status=page.locator('#lobby-status')
        game=page.locator('#game')
        leave=page.locator('#leave')
        join(page,'ExitReceiptA',touch=True)
        page.evaluate("()=>{window.qaControlsClosing=true;leaveFixture.hold=true;}")
        leave.tap()
        expect(page.locator('#lobby')).to_be_visible(timeout=1000)
        expect(status).to_be_empty()
        assert page.evaluate('leaveFixture.attempts')==1
        assert page.evaluate("sessionStorage.getItem('snake.resume.v1')")==None
        page.evaluate('leaveFixture.held()')
        expect(status).to_contain_text('Сервер не подтвердил выход')
        assert page.evaluate('leaveFixture.attempts')==1

        # A late reply from room B must not report a problem in room C.
        page.locator('#friend-code').fill('')
        b=join(page,'ExitReceiptB',touch=True)
        leave.tap()
        expect(page.locator('#lobby')).to_be_visible(timeout=1000)
        page.evaluate('()=>{leaveFixture.previous=leaveFixture.held;}')
        expect(status).to_be_empty()
        page.locator('#friend-code').fill('')
        c=join(page,'ExitReceiptC',touch=True)
        assert b!=c
        newer_message=status.text_content()
        page.evaluate("async()=>{leaveFixture.previous();await Promise.resolve();}")
        expect(game).to_be_visible()
        expect(page.locator('#room-code')).to_have_text(c)
        expect(status).to_have_text(newer_message)
        assert page.evaluate('leaveFixture.attempts')==2

        # Successful ordinary leave returns immediately and stays quiet.
        page.evaluate('leaveFixture.hold=false')
        with page.expect_response(lambda r:r.request.method=='POST' and urlsplit(r.url).path.endswith('/leave')) as receipt:
            leave.tap()
        assert receipt.value.status==200 and receipt.value.json()=={'ok':True}
        expect(page.locator('#lobby')).to_be_visible()
        expect(status).to_be_empty()
        assert page.evaluate('leaveFixture.attempts')==3
        page.locator('#friend-code').fill('')
        join(page,'ExitReceiptD',touch=True)
        page.evaluate("()=>Object.defineProperty(navigator,'onLine',{configurable:true,value:false})")
        leave.tap()
        expect(page.locator('#lobby')).to_be_visible(timeout=1000)
        expect(status).to_contain_text('запрос на выход не отправлен')
        page.evaluate("()=>{delete navigator.onLine;}")
        assert page.evaluate('leaveFixture.attempts')==3
        assert events==['room','room','room','leave','room'],events
        return {'engine':browser.browser_type.name,'width':width,'immediateExit':True,'noReplay':True,'staleReplyFenced':True,'confirmedExitQuiet':True}

if __name__=='__main__':
    with sync_playwright() as pw,app() as origin:
        for engine,env,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
            with getattr(pw,engine).launch(executable_path=os.environ[env]) as browser:
                print(json.dumps(scenario(browser,origin,width)),flush=True)
