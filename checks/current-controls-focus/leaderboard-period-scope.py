"""The real default/URL filters are named with their actual rolling periods."""
import os
from playwright.sync_api import expect, sync_playwright
from run import actor, app

with sync_playwright() as pw:
    for kind,key,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
        with app('public-short-lobby-fixture.mjs') as origin, getattr(pw,kind).launch(executable_path=os.environ[key]) as browser, actor(browser,origin,width,True) as (page,admissions):
            page.goto(origin+'/leaderboard')
            table=page.get_by_role('table')
            expect(table).to_have_accessible_name('Последние 7 дней · Все арены')
            expect(page.locator('#status')).to_contain_text('пока нет результатов')
            page.get_by_role('button',name='День',exact=True).click()
            expect(table).to_have_accessible_name('Последние 24 часа · Все арены')
            page.get_by_role('button',name='Лёд',exact=True).click()
            expect(table).to_have_accessible_name('Последние 24 часа · Лёд')
            expect(page).to_have_url(origin+'/leaderboard?period=day&arena=ice')
            page.reload()
            expect(table).to_have_accessible_name('Последние 24 часа · Лёд')
            page.go_back()
            expect(table).to_have_accessible_name('Последние 24 часа · Все арены')
            page.get_by_role('button',name='Всё время',exact=True).click()
            expect(table).to_have_accessible_name('Всё время · Все арены')
            expect(page.locator('.note')).to_contain_text('сутки по UTC')
            assert page.evaluate('document.documentElement.scrollWidth===innerWidth')
            assert admissions==[]
            print(kind,width,'rolling scope, history, no horizontal overflow',flush=True)
