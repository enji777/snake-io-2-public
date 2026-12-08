"""QA-16/17: a held lesson asset cannot lock the game lobby."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app

def check(browser,origin,width):
    with actor(browser,origin,width) as (page,events):
        delayed=[]
        page.route(origin+'/training-lesson.js',lambda route:delayed.append(route))
        page.locator('#join-lesson summary').click()
        lesson=page.locator('#lesson-enter')
        lesson.press('Enter')
        expect(lesson).to_be_disabled()
        expect(page.locator('#lobby-status')).to_have_text(
            'Урок не загрузился. Можно запустить обычную тренировку.',timeout=7000)
        expect(lesson).to_be_enabled()
        expect(lesson).to_be_focused()
        expect(page.locator('#quick')).to_be_enabled()
        standard=page.locator('#solo')
        expect(standard).to_be_enabled()
        assert len(delayed)==1 and events==[]
        with page.expect_event('requestfinished',predicate=lambda r:r.url==origin+'/training-lesson.js',timeout=4000):
            delayed[0].continue_()
        page.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
        assert events==[],'late module caused a join without another action'
        standard.press('Enter')
        expect(page.locator('#status')).to_have_text('В сети',timeout=6500)
        page.locator('#round-start').press('Enter')
        page.wait_for_function('()=>qaControls.frame?.phase==="active"',timeout=6200)
        expect(page.locator('#training-lesson')).to_be_hidden()
        assert events==['room','start-round'],events
    with actor(browser,origin,width) as (page,events):
        page.locator('#join-lesson summary').click()
        page.locator('#lesson-enter').press('Enter')
        expect(page.locator('#status')).to_have_text('В сети',timeout=6500)
        page.locator('#round-start').press('Enter')
        expect(page.locator('#training-lesson-text')).to_contain_text('1/4',timeout=6200)
        assert events==['room','start-round'],events
    return dict(engine=browser.version,width=width,stallUnblocksLobby=True,noLateJoin=True,
        standardTrainingWorks=True,healthyLessonWorks=True)

if __name__=='__main__':
    kind=os.environ['QA_ENGINE'];width={'chromium':320,'webkit':768}[kind]
    opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
    with sync_playwright() as pw,getattr(pw,kind).launch(**opts) as browser,app() as origin:
        print(json.dumps(check(browser,origin,width),ensure_ascii=False),flush=True)
