"""Parking or losing the link before the optional lesson loads retires admission."""
import json
import os

from playwright.sync_api import expect, sync_playwright
from run import actor, app


def check(browser,origin,width,edge):
    with actor(browser,origin,width,touch=True) as (page,events):
        delayed=[]
        page.route(origin+'/training-lesson.js',lambda route:delayed.append(route))
        page.locator('#join-lesson summary').tap()
        lesson=page.locator('#lesson-enter')
        lesson.tap()
        page.wait_for_function("document.getElementById('lesson-enter').disabled")
        expect(page.locator('#lobby-status')).to_have_text('Готовлю тренировку…')
        if edge=='park':
            page.evaluate("dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))")
        else:
            page.evaluate("""() => {
              Object.defineProperty(navigator,'onLine',{configurable:true,value:false});
              dispatchEvent(new Event('offline'));
            }""")
        expect(lesson).to_be_enabled(timeout=2200)
        expect(page.locator('#lobby-status')).to_have_text('Урок не начат. Открой его ещё раз, когда будешь готов.')
        assert len(delayed)==1 and events==[]
        if edge=='park':
            page.evaluate("dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))")
        else:
            page.evaluate("delete navigator.onLine;dispatchEvent(new Event('online'))")
        with page.expect_event('requestfinished',predicate=lambda r:r.url==origin+'/training-lesson.js'):
            delayed[0].continue_()
        page.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
        assert events==[] and page.locator('#lobby').is_visible()
        lesson.tap()
        expect(page.locator('#status')).to_have_text('В сети',timeout=6500)
        page.locator('#round-start').tap()
        expect(page.locator('#training-lesson-text')).to_contain_text('1/4',timeout=6500)
        assert events==['room','start-round'],events
        return dict(engine=browser.browser_type.name,width=width,edge=edge,
                    noLateRoom=True,freshTapStartsLesson=True)


if __name__=='__main__':
    with sync_playwright() as pw:
        for engine,width,exe in [('chromium',320,os.environ['CHROMIUM']),('webkit',390,os.environ['QA_WEBKIT'])]:
            with getattr(pw,engine).launch(executable_path=exe) as browser,app() as origin:
                for edge in ('park','offline'):
                    print(json.dumps(check(browser,origin,width,edge)),flush=True)
