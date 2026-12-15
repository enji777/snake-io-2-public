"""Loopback: restore reads after network loss, never repeat a game or reward write."""
import json
import os
from playwright.sync_api import expect, sync_playwright
from run import app

def connection(page,online):
    page.evaluate("""online=>{
      Object.defineProperty(navigator,'onLine',{configurable:true,value:online});
      dispatchEvent(new Event(online?'online':'offline'));
    }""",online)

def frames(page):
    page.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')

def origin_only(context,origin):
    context.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())

def board(browser,origin,width):
    with browser.new_context(viewport={'width':width,'height':650}) as c:
        origin_only(c,origin)
        p=c.new_page()
        calls=[];held=[]
        def intercept(route):
            uri=route.request.url
            mode='ice' if 'arena=ice' in uri else 'any'
            calls.append(mode)
            if len(calls)==2:
                held.append(route)
                return
            name='Ледяная арена' if mode=='ice' else 'Общий результат'
            route.fulfill(status=200,json={'rows':[dict(place=1,name=name,wins=2,best=31,matches=5)]})
        p.route(origin+'/api/account/leaderboard?*',intercept)
        p.goto(origin+'/leaderboard')
        rows=p.locator('#rows')
        status=p.locator('#status')
        expect(rows).to_contain_text('Общий результат')
        connection(p,False)
        expect(status).to_contain_text('последние загруженные результаты')
        expect(rows).to_contain_text('Общий результат')
        p.get_by_role('button',name='Лёд',exact=True).click()
        expect(rows.locator('tr')).to_have_count(0)
        expect(status).to_contain_text('после подключения')
        assert calls==['any']
        connection(p,True)
        p.wait_for_function("document.querySelector('#rows').getAttribute('aria-busy')==='true'")
        assert calls==['any','ice'] and len(held)==1
        connection(p,False)
        connection(p,True)
        expect(rows).to_contain_text('Ледяная арена')
        try:held[0].fulfill(status=200,json={'rows':[dict(place=1,name='Старая строка',wins=1,best=7,matches=1)]})
        except Exception:pass  # Chromium can already have discarded the aborted read.
        frames(p)
        expect(rows).not_to_contain_text('Старая строка')
        expect(p.get_by_role('button',name='Лёд',exact=True)).to_have_attribute('aria-pressed','true')
        assert calls==['any','ice','ice'],calls

def progress(browser,origin,width):
    with browser.new_context(viewport={'width':width,'height':650}) as c:
        origin_only(c,origin)
        def register(name):
            r=c.request.post(origin+'/api/account/register',data={'username':name,'password':'only-loopback-fixture-password'})
            assert r.status==201
        register('ReadReturnA')
        p=c.new_page()
        gets=[];writes=[];held=[]
        p.on('request',lambda r:writes.append(r.url) if r.method=='POST' else None)
        def intercept(route):
            gets.append(1)
            if len(gets)==2:
                held.append((route,route.fetch()))
            else:route.continue_()
        p.route(origin+'/api/account/progress',intercept)
        p.goto(origin+'/progress')
        content=p.locator('#content');name=p.locator('#name')
        expect(content).to_be_visible()
        name.fill('Мой черновик')
        connection(p,False)
        expect(content).to_be_hidden()
        p.locator('#daily').dispatch_event('click')
        p.locator('#name-form').dispatch_event('submit')
        assert len(gets)==1 and writes==[]
        connection(p,True)
        expect(p.locator('#msg')).to_have_text('Загружаем прогресс…')
        connection(p,False)
        connection(p,True)
        expect(content).to_be_visible()
        expect(name).to_have_value('Мой черновик')
        try:
            route,response=held[0]
            route.fulfill(status=200,json={**response.json(),'balance':777})
        except Exception:pass
        frames(p)
        expect(p.locator('#balance')).to_have_text('100')
        assert len(gets)==3 and writes==[]
        connection(p,False)
        register('ReadReturnB')
        connection(p,True)
        expect(content).to_be_hidden()
        expect(name).to_have_value('')
        reopen=p.locator('#progress-reopen')
        expect(reopen).to_be_visible()
        reopen.click()
        expect(content).to_be_visible()
        expect(p.locator('#balance')).to_have_text('100')
        assert len(gets)==5 and writes==[]

if __name__=='__main__':
    with sync_playwright() as pw:
        for engine,width,exe in [('chromium',320,os.environ['CHROMIUM']),('webkit',390,os.environ['QA_WEBKIT'])]:
            with getattr(pw,engine).launch(executable_path=exe) as browser,app() as origin:
                board(browser,origin,width);progress(browser,origin,width)
                print(json.dumps(dict(engine=engine,width=width,currentBoardOnly=True,draftRetained=True,
                    accountSwitchFenced=True,noRepeatedWrites=True)),flush=True)
