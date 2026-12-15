"""One real pickup from the test fixture, normal authority and live HUD."""
from os import environ
from playwright.sync_api import expect, sync_playwright
from run import actor, app, join, safe_heading

with sync_playwright() as pw, app('speed-bonus-fixture.mjs') as origin:
    for kind,key,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
        with getattr(pw,kind).launch(executable_path=environ[key]) as browser, actor(browser,origin,width,True) as (page,events):
            join(page,'QABonus',mode='sandbox',touch=True)
            page.wait_for_function('()=>qaControls.frame?.self?.alive===true')
            safe_heading(page)
            hud=page.locator('#gameplay-powers')
            chip=hud.locator('[data-power=speed]')
            expect(chip).to_be_visible(timeout=5000)
            expect(chip).to_contain_text('Скорость')
            button=page.locator('#boost')
            note=page.locator('#boost-effect-note')
            expect(button).to_have_text('Скорость ⚡')
            expect(note).to_have_text('Бонус ускоряет сам, рывок не нужен.')
            expect(button).to_have_accessible_description('Бонус ускоряет сам, рывок не нужен.')
            expect(chip.locator('polygon')).to_have_attribute('fill','currentColor')
            expect(chip.locator('.gameplay-power-icon')).to_have_attribute('aria-hidden','true')
            expect(hud).to_have_attribute('aria-live','off')
            assert page.evaluate('document.documentElement.scrollWidth===innerWidth')
            expect(chip).to_be_hidden(timeout=4300)
            expect(button).not_to_have_text('Скорость ⚡')
            expect(note).not_to_have_text('Бонус ускоряет сам, рывок не нужен.')
            assert events==['room']
            print(kind,width,'server-collected speed pickup drew SVG timer, then cleared',flush=True)
