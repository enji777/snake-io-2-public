"""Loopback: searching cannot implicitly submit room creation."""
import json
import os
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'current-controls-focus'))
from playwright.sync_api import expect, sync_playwright
from run import actor, app

def check(browser,origin,width):
    with actor(browser,origin,1280) as (host,host_ops),actor(browser,origin,width,True) as (page,ops):
        host.locator('#room-name').fill('Ледяное ущелье')
        host.locator('#room-access').select_option('open')
        host.locator('#submit').click()
        expect(host.locator('#status')).to_have_text('В сети')
        room=host.locator('#room-code').inner_text()
        page.locator('#room-directory summary').press('Enter')
        row=page.locator(f'[data-room-code="{room}"]')
        expect(row).to_be_visible()
        page.locator('#room-filter-summary').press('Enter')
        query=page.locator('#room-filter-query')
        query.fill('ущелье');query.press('Enter')
        # Model native implicit submission without a preceding keydown, a
        # possible software keyboard path; not a claim about a real iPhone.
        query.evaluate('element=>element.form.requestSubmit()')
        expect(page.locator('#lobby')).to_be_visible()
        expect(row).to_be_visible()
        page.wait_for_timeout(160)
        assert not ops
        assert query.evaluate("e=>e.form.id")=='room-directory-search-form'
        row.press('Enter')
        expect(page.locator('#room-code')).to_have_text(room)
        expect(page.locator('#status')).to_have_text('В сети')
        assert ops==host_ops==['room']
        return dict(engine=browser.version,width=width,noImplicitCreation=True,oneExplicitRoomJoin=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,name,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
            if name not in os.environ:continue
            with getattr(pw,kind).launch(executable_path=os.environ[name]) as browser,app() as origin:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows))
