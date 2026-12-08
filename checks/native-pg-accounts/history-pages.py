"""QA-16/DEV-10: actual native PG history pages after 22 ordinary rounds."""
import json
import os
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright,expect
from run import api,local_fixture,profile,sign_in,step

PASSWORD='disposable-owned-history-fixture-791'

def context(browser,cfg,width):
    ctx=browser.new_context(viewport={'width':width,'height':844},has_touch=width<400,
        is_mobile=width<400,ignore_https_errors=True,service_workers='block')
    ctx.route('**/*',lambda route:route.continue_() if route.request.url.startswith(cfg['origin']+'/') else route.abort())
    return ctx

def account(ctx,cfg,name):
    tab=ctx.new_page()
    tab.goto(cfg['origin']+'/',wait_until='domcontentloaded')
    step(tab,'#code').fill(cfg['accessCode'])
    step(tab,'button[type=submit]').click()
    profile(tab,cfg)
    sign_in(tab,name,PASSWORD,register=True)
    expect(tab.locator('#balance')).to_have_text('Игровые монеты: 0')
    return tab

with local_fixture('public-history') as (cfg,audit),sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),
        headless=True,args=['--disable-dev-shm-usage','--no-proxy-server'])
    version=browser.version
    ctx=context(browser,cfg,390)
    profile_tab=account(ctx,cfg,'HistoryMainQA')
    game=ctx.new_page();game.goto(cfg['origin']+'/',wait_until='domcontentloaded')
    expect(game.locator('#shell-player')).to_have_text('HistoryMainQA')
    game.locator('#room-mode').select_option('timed')
    step(game,'#submit','Создать комнату').tap()
    expect(game.locator('#status')).to_have_text('В сети')
    room=game.locator('#room-code').inner_text()
    start=game.locator('#round-start')
    times=[]
    def round_():
        with game.expect_response(lambda r:r.url==cfg['origin']+'/room/'+room+'/start-round') as started:
            expect(start).to_be_visible(timeout=5000)
            start.tap()
        assert started.value.status==200,started.value.status
        expect(game.locator('#round-results li')).to_have_count(1,timeout=10000)
        ix=len(times)+1;balance=min(ix*10,50)
        for _ in range(45):
            reading=api(game,'/api/account/me')
            if reading['code']==200:
                player=reading['body'];rows=player.get('recentMatches',[])
                if (player['balance']==balance and len(rows)==min(ix,20) and rows[0]['time'] not in times
                    and rows[0]['coins']==(10 if ix<=5 else 0)
                    and (ix<=5 or rows[0]['reason']=='daily_cap')):
                    times.append(rows[0]['time'])
                    return
            game.wait_for_timeout(200)
        raise AssertionError(('settlement not observed',ix))
    for _ in range(21):
        round_()
    profile_tab.bring_to_front();profile_tab.reload(wait_until='domcontentloaded')
    rows=profile_tab.locator('#matches li');more=profile_tab.locator('#history-more')
    refresh=profile_tab.locator('#history-refresh')
    expect(rows).to_have_count(20)
    expect(profile_tab.locator('#history-title')).to_have_text('Последние матчи')
    expect(more).to_have_text('Открыть всю историю')
    def load(button,query=False):
        with profile_tab.expect_response(lambda r:urlparse(r.url).path=='/api/account/history' and
                                          bool(urlparse(r.url).query)==query) as received:
            button.tap()
        assert received.value.status==200
        data=received.value.json()
        return [r['time'] for r in data['matches']],data['nextCursor']
    first,cursor=load(more)
    assert first==list(reversed(times))[:20] and cursor
    expect(more).to_have_text('Показать ещё')
    expect(profile_tab.locator('#history-title')).to_have_text('История матчей')
    first_render=rows.all_text_contents()
    game.bring_to_front();round_();profile_tab.bring_to_front()
    expect(refresh).to_be_visible(timeout=10500)
    assert rows.all_text_contents()==first_render
    older,end=load(more,True)
    assert older==[times[0]] and end is None
    expect(rows).to_have_count(21);expect(more).to_be_hidden()
    expect(rows.last).to_be_focused()
    refreshed,next_cursor=load(refresh)
    assert refreshed==list(reversed(times))[:20] and next_cursor
    expect(profile_tab.locator('#history-title')).to_be_focused()
    expect(refresh).to_be_hidden()
    older,end=load(more,True)
    assert older==list(reversed(times))[-2:] and end is None
    assert len(set(refreshed+older))==22
    expect(rows).to_have_count(22)
    expect(rows.first).to_contain_text('Дневной лимит наград исчерпан')
    expect(rows.last).to_contain_text('+10 монет')
    expect(profile_tab.locator('#history-status')).to_have_text('Больше матчей нет.')
    other=context(browser,cfg,1280);other_tab=account(other,cfg,'HistoryOtherQA')
    expect(other_tab.locator('#matches li')).to_have_count(0)
    expect(other_tab.locator('#history-more')).to_be_hidden()
    assert api(other_tab,'/api/account/history')['body']=={'matches':[],'nextCursor':None}
    step(profile_tab,'#logout').tap()
    expect(rows).to_have_count(0);expect(more).to_be_hidden();expect(refresh).to_be_hidden()
    expect(profile_tab.locator('#history-title')).to_have_text('Последние матчи')
    assert api(profile_tab,'/api/account/history')['code']==401
    other.close();ctx.close();browser.close()
assert audit=={'balances':[0,50],'ledger':5,'capped':17,'finals':22,'pending':0,'players_with_outcomes':1},audit
print(json.dumps({'chromium':version,'profileCssPx':390,'rounds':22,'stableWhileNewRound':True,
                  'noDuplicates':True,'focusMoved':True,'emptyOtherAccount':True,
                  'logoutCleared':True,**audit}))
