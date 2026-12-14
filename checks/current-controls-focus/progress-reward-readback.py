"""Loopback: a lost reward reply reconciles through a read, not a second payout."""
import os
from playwright.sync_api import expect, sync_playwright
from run import actor, app

with sync_playwright() as pw:
    for kind,key,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
        with getattr(pw,kind).launch(executable_path=os.environ[key]) as browser,app() as origin:
            with actor(browser,origin,width,True) as (page,_):
                assert page.evaluate("""async n=>(await fetch('/api/account/register',{
                  method:'POST',headers:{'Content-Type':'application/json'},
                  body:JSON.stringify({username:'RewardReadback'+n,password:'local-fixture-88425'})
                })).status""",width)==201
                path=origin+'/api/account/daily'
                posts=[]
                def commit_and_lose_reply(route):
                    stored=route.fetch()
                    posts.append(stored.status)
                    assert stored.ok,stored.status
                    route.fulfill(status=503,json={'error':'temporarily_unavailable'})
                page.route(path,commit_and_lose_reply)
                page.goto(origin+'/progress')
                expect(page.locator('#balance')).to_have_text('100')
                daily=page.locator('#daily')
                daily.press('Enter')
                retry=page.locator('#progress-retry')
                expect(retry).to_be_focused()
                expect(page.locator('#content')).to_be_hidden()
                retry.press('Enter')
                expect(page.locator('#msg')).to_have_text('Награда дня уже получена.')
                expect(page.locator('#balance')).to_have_text('115')
                expect(daily).to_be_disabled()
                expect(page.locator('#daily-title')).to_be_focused()
                assert posts==[200],posts
                assert page.request.get(origin+'/api/account/progress').json()['balance']==115
                print(kind,width,'one actual payout after lost reply; same account readback; keyboard restored',flush=True)
                # A quest can rotate out between the ambiguous write and read.
                # Synthetic response controls only the list; keep real auth/balance.
                removed=False
                failed=[]
                def quest_read(route):
                    reply=route.fetch().json()
                    reply['quests']=[] if removed else [
                        dict(id='fictional-timed',title='Тестовое задание',claimed=False,
                             done=True,coins=5,goal=1,progress=1)]
                    route.fulfill(json=reply)
                def no_quest_commit(route):
                    failed.append(route.request.method)
                    route.fulfill(status=503,json={'error':'temporarily_unavailable'})
                page.route(origin+'/api/account/progress',quest_read)
                page.route(origin+'/api/account/quests/claim',no_quest_commit)
                page.reload()
                quest=page.locator('[data-progress-quest=fictional-timed]')
                expect(quest).to_be_enabled()
                quest.press('Enter')
                expect(retry).to_be_focused()
                retry.press('Enter')
                expect(page.locator('#msg')).to_have_text('Награда за задание «Тестовое задание» ещё не получена.')
                expect(page.locator('#quests li')).to_be_focused()
                quest.press('Enter')
                expect(retry).to_be_focused()
                removed=True
                retry.press('Enter')
                expect(page.locator('#msg')).to_have_text('Этого задания больше нет в текущем списке.')
                expect(page.locator('#quests-title')).to_be_focused()
                assert failed==['POST','POST'] and posts==[200],(failed,posts)
                expect(page.locator('#balance')).to_have_text('115')
                print(kind,width,'unclaimed and rotated quest readback, no automatic writes',flush=True)
