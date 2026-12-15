"""Existing guest final -> normal profile -> signed future match on real PG/TLS."""
import importlib.util
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
spec=importlib.util.spec_from_file_location('quick_browser',Path(__file__).with_name('run.py'))
quick=importlib.util.module_from_spec(spec);spec.loader.exec_module(quick)
Client,local_fixture,step,api=quick.Client,quick.local_fixture,quick.step,quick.api

def start(client):
    p=client.p
    p.locator('#room-mode').select_option('timed')
    p.locator('select[name=arena]').select_option('night')
    seat=client.admit(step(p,'#submit'),False,'night')
    target=client.origin+'/room/'+seat['room']+'/start-round'
    with p.expect_response(lambda r:r.url==target and r.request.method=='POST') as started:
        client.press(step(p,'#round-start','Начать раунд'))
    assert started.value.status==200
    expect(p.locator('#round-results li')).to_have_count(1,timeout=14000)
    client.phase(seat,'finished')
    return seat

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),headless=True,
                               args=['--no-proxy-server','--disable-dev-shm-usage'])
    with local_fixture('enabled') as (cfg,audit):
        c=Client(browser,cfg,320)
        p=c.p
        try:
            guest=start(c)
            original=p.locator('#round-results').inner_text()
            next_btn=p.get_by_role('button',name='Войти в аккаунт',exact=True)
            reward=p.locator('#open-final-reward-profile')
            expect(next_btn).to_be_visible();expect(reward).to_be_hidden()
            expect(p.locator('#result-reward-note')).to_contain_text('заново зайди в комнату или создай новую')
            assert p.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
            shell=p.locator('#shell-profile')
            dialog=p.frame_locator('#shell-profile-frame')
            close=p.locator('[data-shell-close=shell-profile]')
            c.press(next_btn);expect(shell).to_be_visible()
            expect(p.locator('#shell-profile-frame')).to_have_attribute('src','/profile?embed=1')
            expect(dialog.locator('#auth')).to_be_visible()
            c.press(close);expect(shell).to_be_hidden();expect(next_btn).to_be_focused()
            c.press(next_btn);expect(dialog.locator('#auth')).to_be_visible()
            dialog.locator('#auth input[name=username]').fill('GuestNextRoundQA')
            dialog.locator('#auth input[name=password]').fill('disposable-guest-next-browser-519')
            with p.expect_response(lambda r:r.url==cfg['origin']+'/api/account/register') as register:
                c.press(dialog.locator('#auth button[value=register]'))
            assert register.value.status==201
            expect(dialog.locator('#balance')).to_have_text('Игровые монеты: 100')
            expect(p.locator('#shell-player')).to_have_text('GuestNextRoundQA')
            expect(next_btn).to_be_hidden();expect(reward).to_be_hidden()
            c.press(close);expect(p.locator('#shell-account-button')).to_be_focused()
            assert c.resume_locator()==guest and p.locator('#round-results').inner_text()==original
            expect(p.locator('#result-reward-note')).to_contain_text('заново зайди в комнату или создай новую')
            c.wallet(True)
            c.press(step(p,'#leave'));expect(p.locator('#lobby')).to_be_visible()
            signed=start(c)
            assert signed['room']!=guest['room'] and len(c.admissions)==2
            expect(next_btn).to_be_hidden();expect(reward).to_be_visible()
            expect(p.locator('#shell-balance')).to_have_text('110 монет',timeout=12000)
            private=api(p,'/api/account/me')['body']
            assert private['balance']==110 and len(private['recentMatches'])==1 and private['recentMatches'][0]['coins']==10
            assert not c.errors and not c.off
        finally:
            c.ctx.close()
    assert audit=={'balances':[110],'ledger':1,'receipts':1,'outcomes':1,'lifecycle':1,
                   'starter_events':1,'other_account_events':0},audit
    print(json.dumps({'chromium':browser.version,'view':320,'guestFutureAction':True,
       'focusRestored':True,'noRetroactiveCoins':True,'nextSignedPayout':True,**audit}))
    browser.close()
