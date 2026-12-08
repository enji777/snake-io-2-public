"""One real signed purchase and equip; guest artwork must come back on logout."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app
with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app() as origin:
    with actor(browser,origin,390,True) as (page,admissions):
        writes=[]
        page.on('request',lambda r:writes.append(r.url.rsplit('/',1)[1]) if r.url.startswith(origin+'/api/account/') and r.method=='POST' else None)
        tile=page.locator('#arcade-skins')
        cover=page.locator('.arcade-skin-head')
        color=lambda:cover.evaluate('el=>getComputedStyle(el).fill')
        guest=color()
        tile.tap()
        frame=page.frame_locator('#shell-profile-frame')
        expect(frame.locator('#auth')).to_be_visible()
        assert 'view=shop' not in page.locator('#shell-profile-frame').get_attribute('src')
        assert frame.locator('body').evaluate('el=>el.ownerDocument.activeElement?.tagName')!='INPUT'
        frame.locator('#auth [name=username]').fill('RecoverySkin')
        frame.locator('#auth [name=password]').fill('fixture-only-password')
        with page.expect_response(lambda r:r.url.endswith('/api/account/register')) as registered:
            frame.locator('#auth [value=register]').tap()
        assert registered.value.status==201
        expect(frame.locator('#balance')).to_have_text('Игровые монеты: 100')
        page.locator('[data-shell-close="shell-profile"]').tap()
        expect(tile).to_be_focused()
        expect(page.locator('#shell-player')).to_have_text('RecoverySkin')
        tile.tap()
        expect(page.locator('#shell-profile-frame')).to_have_attribute('src','/profile?embed=1&view=shop')
        expect(frame.locator('#shop-title')).to_be_focused()
        mint=frame.locator('button[data-item-id=mint]')
        mint.tap()
        with page.expect_response(lambda r:r.url.endswith('/api/account/buy')) as purchased:
            frame.locator('#shop-accept').tap()
        assert purchased.value.status==200
        expect(mint).to_have_text('Выбрать')
        expect(frame.locator('#balance')).to_have_text('Игровые монеты: 40')
        with page.expect_response(lambda r:r.url.endswith('/api/account/equip')) as equipped:
            mint.tap()
        assert equipped.value.status==200
        expect(mint).to_have_text('Выбран')
        page.locator('[data-shell-close="shell-profile"]').tap()
        expect(tile).to_be_focused()
        expect(page.locator('#arcade-equipped')).to_have_text('Выбран: Мята')
        assert color()!=guest
        tile.tap()
        expect(frame.locator('#shop-title')).to_be_focused()
        frame.locator('#logout').tap()
        expect(frame.locator('#auth')).to_be_visible()
        page.locator('[data-shell-close="shell-profile"]').tap()
        expect(page.locator('#arcade-equipped')).to_have_text('Собери свою змейку')
        assert color()==guest and admissions==[]
        assert writes==['register','buy','equip','logout'],writes
print(json.dumps(dict(width=390,signedShopFocus=True,purchasedOnce=True,balance=40,guestAccentRestored=True)))
