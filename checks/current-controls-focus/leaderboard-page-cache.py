"""A suspended ordinary standings read cannot restart until pageshow."""
import json
import os
from urllib.parse import parse_qs,urlsplit

from playwright.sync_api import expect, sync_playwright
from run import actor, app

BOARD='/api/account/leaderboard'
PARK="dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))"
SHOW="dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))"


def check(browser,origin,width):
    with actor(browser,origin,width,True) as (p,admissions):
        reads=[]
        def intercept(route):
            query=parse_qs(urlsplit(route.request.url).query)
            key=(query.get('period',['week'])[0],query.get('arena',[''])[0])
            reads.append(key)
            route.fulfill(json={'rows':[dict(place=1,name=f'Таблица {key[0]} {key[1]}',
                                             wins=1,matches=2,best=15,food=18)],
                                'period':key[0],**({'arena':key[1]} if key[1] else {})})
        p.route(origin+BOARD+'?*',intercept)
        p.goto(origin+'/leaderboard')
        rows=p.locator('#rows')
        expect(rows).to_contain_text('Таблица week')
        p.evaluate("""() => {
          const fetcher=window.fetch;
          window.qaHoldBoardPage=true;
          window.fetch=(url,options)=>{
            if(qaHoldBoardPage&&String(url).startsWith('/api/account/leaderboard?period=day'))
              return fetcher(url,options).then(reply=>new Promise(resolve=>{
                qaHoldBoardPage=false;
                window.qaFinishParkedBoard=()=>resolve(reply);
                document.body.dataset.qaHeldBoard='yes';
              }));
            return fetcher(url,options);
          };
        }""")
        day=p.get_by_role('button',name='День',exact=True)
        ice=p.get_by_role('button',name='Лёд',exact=True)
        day.tap()
        expect(p.locator('body')).to_have_attribute('data-qa-held-board','yes')
        assert len(reads)==2,reads
        p.evaluate(PARK)
        p.evaluate("dispatchEvent(new Event('online'));dispatchEvent(new Event('focus'))")
        ice.dispatch_event('click')
        p.evaluate("qaFinishParkedBoard()")
        p.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
        assert len(reads)==2, f'Standings read before pageshow: {reads}'
        assert 'arena=' not in p.url
        expect(rows.locator('tr')).to_have_count(0)
        with p.expect_response(lambda r:r.url.startswith(origin+BOARD+'?') and r.ok) as fresh:
            p.evaluate(SHOW)
        assert parse_qs(urlsplit(fresh.value.url).query)=={'period':['day']}
        expect(rows).to_contain_text('Таблица day')
        expect(day).to_have_attribute('aria-pressed','true')
        assert reads==[('week',''),('day',''),('day','')]
        ice.tap()
        expect(rows).to_contain_text('Таблица day ice')
        assert reads[-1]==('day','ice') and admissions==[]
        return dict(engine=browser.browser_type.name,width=width,noEarlyRead=True,
                    staleResultIgnored=True,filtersKept=True,newTapWorks=True)


if __name__=='__main__':
    with sync_playwright() as pw:
        for engine,width,exe in [('chromium',320,os.environ['CHROMIUM']),('webkit',390,os.environ['QA_WEBKIT'])]:
            with getattr(pw,engine).launch(executable_path=exe) as browser,app() as origin:
                print(json.dumps(check(browser,origin,width)),flush=True)
