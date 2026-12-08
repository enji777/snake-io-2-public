"""Actual signed loopback app upgrade, PostgreSQL restart and separate restore."""
import json
import os
from pathlib import Path
import re
import select
import subprocess
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright,expect
from run import player,profile,sign_in,api

HERE=Path(__file__).resolve().parent
PASSWORDS=('only synthetic upgrade alpha 73','only synthetic upgrade beta 89')
NAMES=('DurableUpgradeAlpha','DurableUpgradeBeta')
EXPECTED=(('mint','Мята',50),('sunset','Закат',10))

def read_line(child):
    if not select.select([child.stdout],[],[],25)[0]:raise AssertionError('owned_fixture_timeout')
    line=child.stdout.readline()
    assert line,'owned_fixture_no_reply'
    return json.loads(line)

def send(child,command):
    child.stdin.write(command+'\n');child.stdin.flush()
    return read_line(child)

def buy(p,item):
    action=p.locator(f'#items button[data-item-id={item}]')
    action.click()
    p.locator('#shop-accept').click()
    expect(action).to_have_text('Выбрать')
    action.click()
    expect(action).to_have_text('Выбран')

def check_progress(p,cfg,index):
    profile(p,cfg)
    expected=EXPECTED[index]
    expect(p.locator('#balance')).to_have_text('Игровые монеты: '+str(expected[2]))
    expect(p.locator('#equipped')).to_have_text('Текущий облик: '+expected[1])
    expect(p.locator('#matches li')).to_have_count(1)
    expect(p.locator('#matches li')).to_contain_text('+10')
    got=api(p,'/api/account/me')['body']
    return {'balance':got['balance'],'equipped':got['equipped'],'inventory':got['inventory'],'history':got['recentMatches']}

def round_result(first,second,cfg):
    for p in (first,second):
        p.goto(cfg['origin']+'/')
        expect(p.locator('#lobby')).to_be_visible()
    first.locator('#submit').click()
    expect(first.locator('#room-code')).to_have_text(re.compile(r'^[A-Z2-9]{6}$'))
    second.locator('[name=room]').fill(first.locator('#room-code').inner_text())
    second.locator('#submit').click()
    for p in (first,second):expect(p.locator('#status')).to_have_text('В сети')
    roster=first.locator('#waiting-roster-list')
    if roster.count():
        expect(roster.locator('li')).to_have_count(2)
        expect(roster.locator('.waiting-roster-link')).to_have_count(0)
    with first.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/start-round')) as reply:
        first.locator('#round-start').click()
    assert reply.value.status==200,reply.value.status
    for p in (first,second):expect(p.locator('#round-results li')).to_have_count(2,timeout=14000)
    result=lambda p:[x.replace(' (ты)','') for x in p.locator('#round-results li').all_text_contents()]
    assert result(first)==result(second)

def restore_exclusions(browser,cfg):
    # All involved browser profiles are disposable. The owner SQL audit
    # after these mode attempts must still match the original single receipt.
    a,b=player(browser,cfg,390),player(browser,cfg,1280)
    try:
        # Keep one existing signed identity during exclusions, so cap or
        # universal guest rules cannot mask accidental mode rewards.
        profile(a,cfg);sign_in(a,NAMES[0],PASSWORDS[0]);a.goto(cfg['origin']+'/')
        for p in (a,b):p.locator('#quick').click()
        for p in (a,b):expect(p.locator('#round-results li')).to_have_count(2,timeout=14000)
        for p in (a,b):
            p.locator('#leave').click();expect(p.locator('#lobby')).to_be_visible()
        a.locator('#solo').click()
        a.locator('#round-start').click()
        expect(a.locator('#round-results li').first).to_be_visible(timeout=14000)
        a.locator('#leave').click()
        expect(a.locator('#lobby')).to_be_visible()
        a.locator('#room-mode').select_option('sandbox')
        a.locator('#submit').click()
        expect(a.locator('#status')).to_have_text('В сети')
        a.locator('#leave').click();expect(a.locator('#lobby')).to_be_visible()
        check_progress(a,cfg,0)
        # A separate entirely unsigned ordinary timed match.
        b2=player(browser,cfg,1280)
        try:
            round_result(b,b2,cfg)
            assert api(b,'/api/account/me')['code']==401
            # Sign into an existing reward-eligible account only after the
            # guest final. Its earlier signed match is the sole history row.
            profile(b,cfg);sign_in(b,NAMES[1],PASSWORDS[1])
            after_late_login=check_progress(b,cfg,1)
            assert len(after_late_login['history'])==1 and after_late_login['balance']==10
        finally:
            b2.context.close()
    finally:
        a.context.close();b.context.close()

if __name__=='__main__':
    args=['node',str(HERE/'upgrade-restore-fixture.mjs'),os.environ['SNAKE_PRIOR_ROOT'],os.environ['SNAKE_PRIOR_MANIFEST']]
    with TemporaryDirectory() as work, open(Path(work)/'fixture.err','w+') as stderr:
        child=subprocess.Popen(args,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=stderr,text=True)
        try:
            cfg=read_line(child)
            assert re.fullmatch(r'https://127\.0\.0\.1:[1-9][0-9]{1,4}',cfg['origin'])
            with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM')) as browser:
                team=[player(browser,cfg,width) for width in (390,1280)]
                for i,p in enumerate(team):
                    profile(p,cfg);sign_in(p,NAMES[i],PASSWORDS[i],register=True);buy(p,EXPECTED[i][0])
                round_result(*team,cfg)
                before=[check_progress(p,cfg,i) for i,p in enumerate(team)]
                assert send(child,'upgrade')['restartedPostgres']
                upgraded=[player(browser,cfg,width) for width in (390,1280)]
                for i,p in enumerate(upgraded):
                    profile(p,cfg);sign_in(p,NAMES[i],PASSWORDS[i])
                    assert check_progress(p,cfg,i)==before[i]
                recovered=send(child,'restore')
                assert recovered['distinctCluster'] and recovered['copiedSessionsRevoked']>=2
                assert recovered['targetPreflightDeniedWrongIdentityProfileAndGrants']
                assert recovered['sameLengthCorruptionBlockedBeforeRestore'] and recovered['restoreUsedVerifiedDescriptor']
                for p in team+upgraded:
                    assert api(p,'/api/account/me')['code']==401
                    p.context.close()
                fresh=[player(browser,cfg,width) for width in (390,1280)]
                for i,p in enumerate(fresh):
                    profile(p,cfg);sign_in(p,NAMES[i],PASSWORDS[i])
                    assert check_progress(p,cfg,i)==before[i]
                    p.context.close()
                restore_exclusions(browser,cfg)
                handoff=send(child,'handoff')
                assert handoff['secondProcessReadyBeforeStop'] is False
                assert handoff['oldAuthorityUnchangedUntilStop'] and handoff['newAuthorityAfterStop']
                after_handoff=[player(browser,cfg,width) for width in (390,1280)]
                for i,p in enumerate(after_handoff):
                    profile(p,cfg);sign_in(p,NAMES[i],PASSWORDS[i])
                    assert check_progress(p,cfg,i)==before[i]
                    p.context.close()
                final=send(child,'done')
                assert final['unchangedAfterTraffic']
                child.wait(10);assert child.returncode==0
                print(json.dumps({'chromium':browser.version,'viewports':[390,1280],'sameFinal':True,
                    'signedAccountLoginAfterUpgradeAndRestore':2,'guestQuickTrainingSandboxNoAwards':True,'lateGuestLoginNoRetroactiveAward':True,
                    'postgres':final['postgres'],'restore':recovered,'handoff':handoff,'rawCredentialsIncluded':False}),flush=True)
        finally:
            if child.poll() is None:
                child.stdin.close()
                try:child.wait(12)
                except subprocess.TimeoutExpired:child.terminate();child.wait(10)
            if child.returncode:
                stderr.seek(0)
                data=stderr.read().strip().splitlines()
                if data:
                    try:print(json.dumps(json.loads(data[-1])))
                    except ValueError:print('owned fixture terminated without a structured result')
