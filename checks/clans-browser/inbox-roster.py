import os,sys,json
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright,expect
here=Path(__file__).resolve().parent
sys.path.insert(0,str(here))
from run import app,profile,auth,mutate,wallet,CLAN

def founder(page,ui,account,clan,tag):
    auth(page,ui,account)
    form=ui.locator('#clan-create')
    expect(form).to_be_visible()
    form.locator('[name=name]').fill(clan)
    form.locator('[name=tag]').fill(tag)
    mutate(page,form.locator('button'),status=201)

def invite(page,ui,member):
    form=ui.locator('#clan-invite')
    form.locator('[name=username]').fill(member)
    mutate(page,form.locator('button'),'/invite')

def run(browser,origin):
    with profile(browser,origin) as (first,left,first_writes),profile(browser,origin) as (second,right,_),profile(browser,origin,320,True) as (guest,ui,writes):
        founder(first,left,'AuroraLeader','Северное сияние','AURA')
        founder(second,right,'GlacierLeader','Ледники','ICE')
        auth(guest,ui,'ClanInboxPlayer',touch=True)
        heading=ui.locator('#clan-invitation-title')
        invite(first,left,'ClanInboxPlayer')
        guest.bring_to_front();ui.locator('#clan-refresh').tap()
        expect(heading).to_have_text('Приглашения в кланы: 1')
        item=ui.get_by_role('link',name='Кланы: входящих приглашений 1')
        expect(item).to_have_text('Кланы · 1')
        item.tap();expect(heading).to_be_focused()
        first_choice=ui.get_by_role('button',name='Принять приглашение в клан Северное сияние')
        expect(first_choice).to_be_visible()
        invite(second,right,'ClanInboxPlayer')
        guest.bring_to_front()
        first_choice.focus()
        refresh=ui.locator('#clan-refresh')
        refresh.evaluate('el=>el.click()')
        expect(heading).to_have_text('Приглашения в кланы: 2')
        expect(ui.get_by_role('link',name='Кланы: входящих приглашений 2')).to_have_text('Кланы · 2')
        expect(first_choice).to_be_focused()
        assert not writes
        mutate(guest,first_choice,'/accept',touch=True)
        expect(ui.locator('#clan-name')).to_contain_text('Северное сияние')
        expect(ui.locator('#clan-title')).to_be_focused()
        assert writes==[CLAN+'/accept']
        expect(ui.get_by_role('link',name='Кланы',exact=True)).to_have_attribute('href','#clan-title')
        assert wallet(guest,origin)==(100,[])
        first.bring_to_front()
        left.locator('#clan-refresh').click()
        expect(left.locator('#clan-members-title')).to_have_text('Состав клана: 2')
        query=left.locator('#clan-members-query')
        roster=left.locator('#clan-members')
        note=left.locator('#clan-members-filter-note')
        n=len(first_writes)
        query.fill('INBOX')
        expect(note).to_have_text('Найдено: 1 из 2.')
        expect(roster.locator('li:visible')).to_have_count(1)
        expect(roster.get_by_role('button',name='Исключить · ClanInboxPlayer')).to_be_visible()
        assert len(first_writes)==n,first_writes
        query.press('Enter')
        query.fill('nobody')
        expect(note).to_have_text('Участников с таким именем нет.')
        expect(roster.locator('li:visible')).to_have_count(0)
        query.fill('AURORA')
        expect(roster.locator('li:visible')).to_have_count(1)
        expect(roster.locator('li:visible')).to_contain_text('AuroraLeader')
        left.locator('#clan-refresh').click()
        expect(query).to_have_value('AURORA')
        expect(roster.locator('li:visible')).to_have_count(1)
        assert len(first_writes)==n,first_writes
        return dict(width=320,countUpdates=True,focusRetainedForUnchangedInvite=True,navOpensInbox=True,oneExplicitAccept=True,walletUnchanged=True,rosterSearch=True,noRosterWrites=True)

with TemporaryDirectory(prefix='snake-clan-inbox-qa-') as tmp,sync_playwright() as pw:
    engine=os.getenv('SNAKE_QA_ENGINE','chromium')
    with app(Path(tmp)/'sandbox.sqlite') as origin,getattr(pw,engine).launch(executable_path=os.environ['CHROMIUM']) as browser:
        print(json.dumps(dict(engine=engine,**run(browser,origin))))
