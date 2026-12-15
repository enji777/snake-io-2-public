"""Loopback: real final lists determine result styling, never the other way around."""
import json
import os

from playwright.sync_api import expect, sync_playwright
from run import actor, app, join, result_list


def check(browser, origin, width):
    with actor(browser, origin, 1280) as (host,_), actor(browser, origin, width) as (peer,_):
        code=join(host,'ResultHost')
        join(peer,'ResultGuest',friend=code)
        expect(host.locator('#round-start-roster-note')).to_have_text('Подключены: 2 из 2.')
        host.locator('#round-start').click()
        tones=[]
        for page in [host,peer]:
            result=page.locator('#round-results')
            expect(result.locator('li')).to_have_count(2)
            own=result.locator('.result-own .rank').inner_text()
            shared=result.locator('li .rank').all_text_contents().count('№1')>1
            tone=('tie' if shared else 'win') if own=='№1' else 'place'
            overlay=page.locator('#overlay')
            expect(overlay).to_have_attribute('data-result-tone',tone)
            expected={'tie':'rgb(247, 214, 137)','win':'rgb(166, 244, 154)','place':'rgb(191, 207, 255)'}[tone]
            assert overlay.locator('.notice').evaluate('el=>getComputedStyle(el).borderTopColor')==expected
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
            tones.append(tone)
        assert result_list(host)==result_list(peer)
        expect(host.locator('#round-start-roster-note')).to_have_text('Подключены: 2 из 2.')
        host.locator('#round-start').click()
        host.wait_for_function("""()=>!document.querySelector('#overlay').hasAttribute('data-result-tone')&&
          ['countdown','active'].includes(qaControls.frame?.phase)""")
        return dict(engine=browser.version,width=width,sameFinal=True,tones=tones,resetOnNextRound=True)


if __name__=='__main__':
    with sync_playwright() as pw,app('keyboard-final-fixture.mjs') as origin:
        rows=[]
        for kind,name,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            opts={'executable_path':os.environ[name]} if os.getenv(name) else {}
            with getattr(pw,kind).launch(**opts) as browser:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
