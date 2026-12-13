"""Loopback browser coverage of cached-return events with a deterministic clock."""
import json
import os
from pathlib import Path
import sys
from urllib.parse import parse_qs, urlsplit
from playwright.sync_api import expect, sync_playwright
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'current-controls-focus'))
from run import actor, app

def check(browser,origin,width):
    with actor(browser,origin,width) as (page,writes):
        calls=[]
        def board(route):
            args=parse_qs(urlsplit(route.request.url).query)
            assert args=={'period':['day'],'arena':['ice']}
            calls.append(args)
            route.fulfill(status=200,json={'rows':[] if len(calls)==1 else [
                dict(place=1,name='Новый результат',wins=1,best=31,matches=1)]})
        page.route(origin+'/api/account/leaderboard?*',board)
        page.add_init_script('const realNow=Date.now; globalThis.boardAge=0; Date.now=()=>realNow()+boardAge;')
        page.goto(origin+'/leaderboard?period=day&arena=ice')
        expect(page.locator('#status')).to_contain_text('пока нет результатов')
        page.evaluate("dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))")
        assert len(calls)==1
        page.evaluate("""boardAge=16000;
          dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
          document.dispatchEvent(new Event('visibilitychange'));""")
        expect(page.locator('#rows')).to_contain_text('Новый результат',timeout=2000)
        expect(page.get_by_role('button',name='Лёд',exact=True)).to_have_attribute('aria-pressed','true')
        assert len(calls)==2 and not writes
        return dict(engine=browser.version,width=width,shortSwitchNoRead=True,
                    staleEmptyBoardRefreshed=True,oneReadForBothEvents=True,filterPreserved=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        output=[]
        for kind,name,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
            if name in os.environ:
                with getattr(pw,kind).launch(executable_path=os.environ[name]) as browser,app() as origin:
                    output.append(check(browser,origin,width))
        assert output
        print(json.dumps(output))
