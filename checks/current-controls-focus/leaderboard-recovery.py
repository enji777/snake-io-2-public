"""Loopback public board: stale responses, invalid rows, and retry focus."""
import json
import os

from playwright.sync_api import expect, sync_playwright
from run import actor, app


def row(name):
    return {'place':1,'name':name,'wins':2,'best':31,'matches':4,'food':71}


def check(browser,origin,width):
    with actor(browser,origin,width) as (page,admissions):
        held=[]
        def intercept(route):
            uri=route.request.url
            if 'period=day' in uri and 'arena=' not in uri:
                held.append(route)
            elif 'period=day&arena=ice' in uri:
                route.fulfill(status=200,json={'rows':[row('День: лёд')]})
            elif 'period=all&arena=ice' in uri:
                if not any(x=='all' for x in held):
                    held.append('all')
                    route.fulfill(status=200,json={'rows':[{'place':1,'name':'Неполная строка'}]})
                else:
                    route.fulfill(status=200,json={'rows':[row('Всё время: лёд')]})
            else:
                route.fulfill(status=200,json={'rows':[row('Неделя')]})
        page.route(origin+'/api/account/leaderboard?*',intercept)
        page.goto(origin+'/leaderboard')
        rows=page.locator('#rows')
        expect(rows).to_contain_text('Неделя')
        page.get_by_role('button',name='День',exact=True).click()
        page.wait_for_function("()=>document.querySelector('#status').textContent==='Загружаем…'")
        expect(rows.locator('tr')).to_have_count(0,timeout=900)
        page.get_by_role('button',name='Лёд',exact=True).click()
        expect(rows).to_contain_text('День: лёд')
        try:held[0].fulfill(status=200,json={'rows':[row('Просроченная строка')]})
        except Exception:pass  # Chromium may abort the obsolete request.
        expect(rows).not_to_contain_text('Просроченная строка')
        all_time=page.get_by_role('button',name='Всё время',exact=True)
        all_time.click()
        expect(page.locator('#status')).to_contain_text('Не удалось загрузить')
        expect(rows.locator('tr')).to_have_count(0)
        retry=page.get_by_role('button',name='Повторить загрузку')
        retry.press('Enter')
        expect(rows).to_contain_text('Всё время: лёд')
        expect(retry).to_be_hidden()
        expect(all_time).to_be_focused()
        expect(all_time).to_have_attribute('aria-pressed','true')
        assert admissions==[]
        return dict(engine=browser.version,width=width,noStaleRows=True,invalidRowsRejected=True,retryKeptFilters=True,focusRestored=True)


if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for engine,width,exe in [('chromium',320,os.environ['CHROMIUM']),('webkit',390,os.environ['QA_WEBKIT'])]:
            if engine not in os.getenv('QA_ENGINES','chromium,webkit').split(','):
                continue
            with getattr(pw,engine).launch(executable_path=exe) as browser,app() as origin:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
