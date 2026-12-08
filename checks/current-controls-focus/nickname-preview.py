"""Actual room name preview agrees with the received roster, without an extra join."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app

def check(browser,origin,width):
    with actor(browser,origin,width) as (page,events):
        nick=page.locator('[name=nick]')
        hint=page.locator('#nickname-preview')
        expect(page.locator('#nickname-limit')).to_contain_text('18')
        expect(hint).to_be_hidden()
        nick.fill('КороткаяЗмейка')
        expect(hint).to_be_hidden()
        # Thirteen ASCII letters, five emoji, and a suffix: the allowed
        # prefix is 18 Unicode code points, even though its UTF-16 length is 23.
        expected='ABCDEFGHIJKLM🐍🐍🐍🐍🐍'
        nick.fill(expected+'XYZ')
        expect(hint).to_be_visible()
        expect(hint.locator('bdi')).to_have_text(expected)
        assert events==[]
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        nick.fill('Друг')
        expect(hint).to_be_hidden()
        nick.fill(expected+'XYZ')
        page.locator('#submit').click()
        expect(page.locator('#waiting-roster .waiting-roster-name')).to_have_text(expected)
        assert events==['room']
        return dict(engine=browser.version,width=width,previewMatchesServer=True,nonBMPNotSplit=True,
                    noExtraRequest=True,ordinaryShortNameUnchanged=True)

if __name__=='__main__':
    rows=[]
    with sync_playwright() as pw:
        for kind,width in [('chromium',320),('webkit',390)]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app() as origin:
                rows.append(check(browser,origin,width))
    print(json.dumps(rows,ensure_ascii=False),flush=True)
