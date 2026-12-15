"""Loopback: explicit arena switches expose one status and keep shared selection."""
from os import environ
from playwright.sync_api import expect, sync_playwright
from run import actor, app

with sync_playwright() as pw, app() as origin:
    for kind,key,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
        with getattr(pw,kind).launch(executable_path=environ[key]) as browser, actor(browser,origin,width,True) as (page,events):
            button=page.locator('#arcade-arena-swap')
            status=page.locator('#arcade-arena-announcement')
            arena=page.locator('#play-arena')
            title=page.locator('#title')
            expect(status).to_have_text('')
            expect(status).to_have_attribute('role','status')
            expect(title).to_have_text('Ночной биом')
            assert status.evaluate("e=>e.getBoundingClientRect().width<=1&&getComputedStyle(e).clipPath==='inset(50%)'")
            button.tap()
            expect(status).to_have_text('Выбрана арена: Лёд')
            expect(button).to_have_text('В ночной биом')
            expect(arena).to_have_value('ice')
            arena.select_option('night')
            expect(status).to_have_text('')
            expect(title).to_have_text('Ночной биом')
            button.tap()
            expect(status).to_have_text('Выбрана арена: Лёд')
            assert page.evaluate("JSON.parse(localStorage.getItem('snake.play-arena.v1'))")== 'ice'
            assert not events
            page.reload(wait_until='domcontentloaded')
            expect(title).to_have_text('Лёд')
            expect(status).to_have_text('')
            assert page.evaluate('document.documentElement.scrollWidth===innerWidth')
            print(kind,width,'shortcut announced only when asked; select and persisted arena agree',flush=True)
