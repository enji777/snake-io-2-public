"""Loopback browser coverage of the cover, its live arena control and Rooms entry."""
from os import environ
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from run import actor, app

with sync_playwright() as pw, app() as origin:
    for kind, key in [('chromium','CHROMIUM'), ('webkit','QA_WEBKIT')]:
        with getattr(pw,kind).launch(executable_path=environ[key]) as browser:
            for width in (320,390,1280):
                with actor(browser,origin,width,touch=width<500) as (page,events):
                    hero=page.locator('#arcade-hero')
                    art=page.locator('.arcade-art')
                    assert art.get_attribute('aria-hidden')=='true'
                    copy=page.locator('.arcade-hero-copy')
                    a,b=art.bounding_box(),copy.bounding_box()
                    assert (a['x']+a['width']<=b['x']) if width==1280 else (a['y']+a['height']<=b['y'])
                    for selector in ('#quick','#arcade-arena-swap','#room-directory>summary'):
                        assert page.locator(selector).bounding_box()['height']>=44
                    assert page.evaluate('document.documentElement.scrollWidth')==width
                    expect(hero.locator('h1')).to_have_text('Ночной биом')
                    if environ.get('QA_OUT'):
                        target=Path(environ['QA_OUT'])/f'{kind}-{width}-night.png'
                        hero.screenshot(path=target)
                    night=hero.locator('.arcade-light-core').evaluate("e=>getComputedStyle(e).stopColor")
                    page.locator('#arcade-arena-swap').click()
                    expect(hero.locator('h1')).to_have_text('Лёд')
                    expect(page.locator('#play-arena')).to_have_value('ice')
                    assert hero.locator('.arcade-light-core').evaluate("e=>getComputedStyle(e).stopColor")!=night
                    if environ.get('QA_OUT'):
                        target=Path(environ['QA_OUT'])/f'{kind}-{width}-ice.png'
                        hero.screenshot(path=target)
                    with page.expect_response(lambda r:r.url==origin+'/rooms' and r.status==200):
                        page.locator('#room-directory>summary').click()
                    expect(page.locator('#room-directory')).to_have_attribute('open','')
                    expect(page.locator('#room-directory-create')).to_be_visible()
                    expect(page.locator('#room-directory-code')).to_be_visible()
                    assert not events
                    print(kind,width,'OK',flush=True)
