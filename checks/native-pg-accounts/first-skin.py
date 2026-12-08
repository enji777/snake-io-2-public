"""Owned browser journey from zero to one paid skin with a synthetic UTC boundary."""
import json
import os
from pathlib import Path
import select
import subprocess
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright,expect
from run import api,profile,sign_in,step

p=subprocess.Popen(['node',str(Path(__file__).with_name('fixture.mjs')),'public-earning'],
                   stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
try:
    assert select.select([p.stdout],[],[],20)[0]
    cfg=json.loads(p.stdout.readline())
    u=urlparse(cfg['origin'])
    assert u.scheme=='https' and u.hostname=='127.0.0.1' and u.port and not u.path
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),headless=True,
                                   args=['--disable-dev-shm-usage','--no-proxy-server'])
        ctx=browser.new_context(viewport={'width':390,'height':844},has_touch=True,is_mobile=True,
                                ignore_https_errors=True,service_workers='block')
        ctx.route('**/*',lambda route:route.continue_() if route.request.url.startswith(cfg['origin']+'/') else route.abort())
        shop=ctx.new_page()
        shop.goto(cfg['origin']+'/',wait_until='domcontentloaded')
        step(shop,'#code').fill(cfg['accessCode'])
        step(shop,'button[type=submit]').click()
        profile(shop,cfg)
        sign_in(shop,'FirstSkinReleaseQA','disposable-tier-earning-819',register=True)
        guide=shop.locator('#shop-earning-guide')
        expect(guide).to_contain_text('Можно играть одному')
        expect(guide).to_contain_text('до 50 за день по UTC')
        expect(guide).to_contain_text('Первый платный облик стоит 60')
        expect(guide).to_contain_text('больше одного дня')
        expect(shop.locator('#balance')).to_have_text('Игровые монеты: 0')
        mint=shop.locator('button[data-item-id=mint]')
        expect(mint).to_be_disabled()

        game=ctx.new_page();game.goto(cfg['origin']+'/',wait_until='domcontentloaded')
        expect(game.locator('#shell-player')).to_have_text('FirstSkinReleaseQA')
        game.locator('#room-mode').select_option('timed')
        step(game,'#submit','Создать комнату').tap()
        expect(game.locator('#status')).to_have_text('В сети')
        room=game.locator('#room-code').inner_text()
        start=game.locator('#round-start')
        def one_round(index,balance,capped=False):
            with game.expect_response(lambda r:r.url==cfg['origin']+'/room/'+room+'/start-round') as started:
                expect(start).to_be_visible(timeout=5000)
                start.tap()
            assert started.value.status==200
            expect(game.locator('#round-results li')).to_have_count(1,timeout=10000)
            # Browser-side exact private profile read, waits for SQL settlement
            # even on a capped match whose wallet does not move.
            for _ in range(45):
                reading=api(game,'/api/account/me')
                if reading['code']==200:
                    m=reading['body']
                    rows=m.get('recentMatches',[])
                    if m['balance']==balance and len(rows)==index and rows[0]['coins']==(0 if capped else 10) and (not capped or rows[0].get('reason')=='daily_cap'):
                        return
                game.wait_for_timeout(200)
            raise AssertionError(('settlement not observed',index,balance,capped))
        for i in range(1,6):one_round(i,10*i)
        one_round(6,50,True)
        shop.close();shop=ctx.new_page()
        profile(shop,cfg)
        expect(shop.locator('#balance')).to_have_text('Игровые монеты: 50',timeout=12000)
        expect(shop.locator('#matches li').first).to_contain_text('Дневной лимит наград исчерпан',timeout=12000)
        expect(shop.locator('button[data-item-id=mint]')).to_be_disabled()
        game.bring_to_front()
        p.stdin.write('owned-next-utc-day\n');p.stdin.flush()
        assert select.select([p.stdout],[],[],8)[0] and json.loads(p.stdout.readline())=={'shifted':True,'priorOutcomes':6}
        one_round(7,60)
        shop.close();shop=ctx.new_page()
        profile(shop,cfg)
        mint=shop.locator('button[data-item-id=mint]')
        expected=api(shop,'/api/account/me')['body']
        assert expected['balance']==60,(expected['balance'],shop.locator('#balance').inner_text())
        expect(shop.locator('#balance')).to_have_text('Игровые монеты: 60',timeout=12000)
        expect(mint).to_be_enabled(timeout=12000)
        mint.tap()
        expect(shop.locator('#shop-confirm')).to_be_visible()
        with shop.expect_response(lambda r:r.url.endswith('/api/account/buy')) as purchased:
            shop.locator('#shop-accept').tap()
        assert purchased.value.status==200
        expect(mint).to_have_text('Выбрать')
        mint.tap()
        expect(mint).to_have_text('Выбран')
        shop.reload(wait_until='domcontentloaded')
        expect(shop.locator('#equipped')).to_contain_text('Мята')
        expect(shop.locator('#balance')).to_have_text('Игровые монеты: 0')
        assert api(shop,'/api/account/me')['body']['inventory']==['mint']
        version=browser.version
        ctx.close();browser.close()
    out,err=p.communicate(input='done\n',timeout=10)
    assert p.returncode==0,err
    result=json.loads(out)
    assert result=={'balances':[0],'ledger':6,'earned_days':2,'capped':1,'finals':7,'mint':1,'purchase':1},result
    print(json.dumps({'chromium':version,'view':390,'visibleGuide':True,'soloTimed':True,'hasControlledUtcBoundary':True,**result}))
finally:
    if p.poll() is None:
        p.terminate()
        p.communicate(timeout=10)
