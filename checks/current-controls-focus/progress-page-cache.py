"""Private progress remains hidden until pageshow, even if a real claim settles."""
import json
import os

from playwright.sync_api import expect, sync_playwright
from run import actor, app

PROGRESS='/api/account/progress'
PARK="dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))"
SHOW="dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))"


def check(browser,origin,width):
    with actor(browser,origin,width,True) as (p,admissions):
        assert p.request.post(origin+'/api/account/register',data={
            'username':'ProgressCacheOwner','password':'only-loopback-fixture-password'
        }).status==201
        p.goto(origin+'/progress')
        content=p.locator('#content')
        expect(content).to_be_visible()
        expect(p.locator('#balance')).to_have_text('100')
        p.locator('#name').fill('Личный черновик')
        p.evaluate("""() => {
          const fetcher=window.fetch;
          const state=window.qaProgressCache={reads:0,posts:0};
          window.fetch=(url,options)=>{
            if(url==='/api/account/progress')state.reads++;
            if(url!=='/api/account/daily')return fetcher(url,options);
            state.posts++;
            return fetcher(url,options).then(async response=>{
              const data=await response.clone().json();
              return new Promise(resolve=>{
                state.release=()=>resolve(response);
                document.body.dataset.qaProgressCommitted=String(data.balance);
              });
            });
          };
        }""")
        p.locator('#daily').tap()
        expect(p.locator('body')).to_have_attribute('data-qa-progress-committed','115')
        p.evaluate(PARK)
        p.evaluate("dispatchEvent(new Event('online'));qaProgressCache.release()")
        expect(content).not_to_have_attribute('aria-busy','true')
        expect(content).to_be_hidden()
        p.evaluate("dispatchEvent(new Event('online'));dispatchEvent(new Event('focus'))")
        assert p.evaluate('qaProgressCache.reads')==0, 'progress GET started before pageshow'
        p.locator('#daily').dispatch_event('click')
        assert p.evaluate('qaProgressCache.posts')==1
        with p.expect_response(lambda r:r.url==origin+PROGRESS and r.request.method=='GET') as read:
            p.evaluate(SHOW)
        assert read.value.ok
        expect(content).to_be_visible()
        expect(p.locator('#name')).to_have_value('Личный черновик')
        expect(p.locator('#balance')).to_have_text('115')
        expect(p.locator('#daily')).to_be_disabled()
        assert p.evaluate('qaProgressCache.reads')==1 and p.evaluate('qaProgressCache.posts')==1
        assert admissions==[]
        return dict(engine=browser.browser_type.name,width=width,
                    hiddenUntilPageShow=True,sameOwnerDraftKept=True,oneActualClaim=True,oneFreshRead=True)


if __name__=='__main__':
    with sync_playwright() as pw:
        for engine,width,exe in [('chromium',320,os.environ['CHROMIUM']),('webkit',390,os.environ['QA_WEBKIT'])]:
            with getattr(pw,engine).launch(executable_path=exe) as browser,app() as origin:
                print(json.dumps(check(browser,origin,width)),flush=True)
