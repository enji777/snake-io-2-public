"""One real Quick leave is reconciled, but a stale follow-up is never started."""
import json
import os

from playwright.sync_api import expect, sync_playwright
from run import actor, app

HOLD = """suffix=>{
  const fetcher=window.fetch;
  window.quickFollowupFixture={replies:[],writes:0};
  window.fetch=(input,init)=>{
    if(typeof input!=='string'||!input.endsWith(suffix)||init?.method!=='POST')return fetcher(input,init);
    window.quickFollowupFixture.writes++;
    return fetcher(input,init).then(reply=>new Promise(resolve=>{
      window.quickFollowupFixture.replies.push({status:reply.status,release:()=>resolve(reply)});
    }));
  };
}"""


def quick(page,origin):
    with page.expect_response(lambda r:r.url==origin+'/room' and r.request.method=='POST') as hit:
        page.locator('#quick').click()
    assert hit.value.status==201
    expect(page.locator('#status')).to_have_text('В сети')
    return hit.value.json()['room']


def check(browser,origin,width,edge,rematch):
    with actor(browser,origin,width,touch=True) as (page,events),actor(browser,origin,1280) as (peer,peer_events):
        room=quick(page,origin)
        if rematch:
            assert quick(peer,origin)==room
            expect(page.locator('#round-results li')).to_have_count(2,timeout=12500)
            button=page.locator('#round-start')
        else:
            button=page.locator('#quick-rooms')
        page.evaluate("room=>{window.qaControlsExpectedClosedStreams=new Set(['/room/'+room+'/stream'])}",room)
        page.evaluate(HOLD,'/leave' if rematch else '/leave-waiting')
        button.tap()
        page.wait_for_function('quickFollowupFixture.replies[0]?.status===200')
        if edge=='park':
            page.evaluate("dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))")
        else:
            page.evaluate("""() => {
              Object.defineProperty(navigator,'onLine',{configurable:true,value:false});
              dispatchEvent(new Event('offline'));
              delete navigator.onLine;
              dispatchEvent(new Event('online'));
            }""")
        page.evaluate("quickFollowupFixture.replies.shift().release()")
        expect(page.locator('#lobby')).to_be_visible(timeout=5000)
        expect(page.locator('#lobby-status')).to_have_text(
            'Предыдущий матч закрыт. Новый поиск можно начать из меню.' if rematch else
            'Поиск отменён. Комнаты можно открыть из меню.')
        assert page.evaluate('quickFollowupFixture.writes')==1
        assert page.locator('#room-directory').get_attribute('open') is None
        assert not page.evaluate("sessionStorage.getItem('snake.resume.v1')")
        assert events==(['room','leave'] if rematch else ['room']),events
        if rematch:
            assert quick(page,origin)!=room
            assert events==['room','leave','room'] and peer_events==['room']
        else:
            page.locator('#room-directory summary').tap()
            expect(page.locator('#room-directory')).to_have_attribute('open','')
            assert events==['room'] and peer_events==[]
        return dict(engine=browser.browser_type.name,width=width,edge=edge,
                    choice='rematch' if rematch else 'rooms',oneLeave=True,noAutomaticFollowUp=True)


if __name__=='__main__':
    with sync_playwright() as pw:
        for engine,width,exe in [('chromium',320,os.environ['CHROMIUM']),('webkit',390,os.environ['QA_WEBKIT'])]:
            with getattr(pw,engine).launch(executable_path=exe) as browser:
                for edge,rematch in [('park',True),('offline',False)]:
                    with app('room-directory-fixture.mjs') as origin:
                        print(json.dumps(check(browser,origin,width,edge,rematch)),flush=True)
