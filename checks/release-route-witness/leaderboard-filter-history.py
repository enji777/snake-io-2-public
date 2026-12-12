"""Loopback: share/reload leaderboard filters and native same-page history."""
import importlib
import json
import os
from urllib.parse import parse_qs, urlsplit
from playwright.sync_api import expect, sync_playwright
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'current-controls-focus'))
from run import actor, app

def check(browser,origin,width):
    with actor(browser,origin,width) as (page,writes):
        calls=[]
        path='/api/account/leaderboard'
        def catalog(route):
            args=parse_qs(urlsplit(route.request.url).query)
            period=args['period'][0];arena=args.get('arena',['any'])[0]
            assert set(args)<=set(['period','arena'])
            assert period in ['day','week','all'] and arena in ['any','ice','night']
            calls.append([period,arena])
            row={'place':1,'name':period+' / '+arena,'wins':2,'best':31,'matches':4}
            route.fulfill(status=200,json={'rows':[row]})
        page.route(origin+path+'?*',catalog)
        page.goto(origin+'/leaderboard?period=day&arena=ice')
        rows=page.locator('#rows')
        expect(rows).to_contain_text('day / ice')
        expect(page.get_by_role('button',name='День',exact=True)).to_have_attribute('aria-pressed','true')
        page.get_by_role('button',name='Всё время',exact=True).click()
        expect(rows).to_contain_text('all / ice')
        assert parse_qs(urlsplit(page.url).query)=={'period':['all'],'arena':['ice']}
        page.get_by_role('button',name='Ночной биом',exact=True).click()
        expect(rows).to_contain_text('all / night')
        assert parse_qs(urlsplit(page.url).query)=={'period':['all'],'arena':['night']}
        page.go_back()
        expect(rows).to_contain_text('all / ice')
        expect(page.get_by_role('button',name='Лёд',exact=True)).to_have_attribute('aria-pressed','true')
        page.go_forward()
        expect(rows).to_contain_text('all / night')
        page.reload(wait_until='domcontentloaded')
        expect(rows).to_contain_text('all / night')
        assert calls==[['day','ice'],['all','ice'],['all','night'],['all','ice'],['all','night'],['all','night']]
        page.goto(origin+'/leaderboard?period=day&period=all&arena=unknown&unused=1')
        expect(rows).to_contain_text('week / any')
        expect(page.get_by_role('button',name='Неделя',exact=True)).to_have_attribute('aria-pressed','true')
        assert not writes and page.evaluate('innerWidth===document.documentElement.scrollWidth')
        return dict(engine=browser.version,width=width,sharedLink=True,reload=True,backForward=True,invalidDefaults=True)
if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,name,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
            with getattr(pw,kind).launch(executable_path=os.environ[name]) as browser,app() as origin:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows))
