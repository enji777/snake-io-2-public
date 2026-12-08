"""Private room policy is restored from the server with the same seat."""
import os
from playwright.sync_api import sync_playwright,expect
from run import app,actor,join
with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app() as root:
    with actor(browser,root,320,True) as (p,events):
        room=join(p,'CodeOnlyQA')
        visibility=p.locator('#room-access-status')
        expect(visibility).to_have_text('Скрыта из списка · вход по коду или ссылке')
        assert all(r['code']!=room for r in p.request.get(root+'/rooms').json()['rooms'])
        p.reload(wait_until='domcontentloaded')
        expect(p.locator('#room-code')).to_have_text(room)
        expect(visibility).to_have_text('Скрыта из списка · вход по коду или ссылке')
        assert events==['room','resume'],events
print('320px: private room unlisted; same seat and visibility after a real reload')
