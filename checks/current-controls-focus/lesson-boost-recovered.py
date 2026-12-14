"""Use accepted input and real pickups to prove press + release; blur/cancel is not success."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import accepted,actor,app,center

def check(browser,root,arena,touch):
    with actor(browser,root,320 if touch else 1280,touch) as (page,ops):
        page.locator('#play-arena').select_option(arena)
        page.locator('#arcade-help-link').click()
        page.locator('#lesson-enter').click()
        expect(page.locator('#status')).to_have_text('В сети')
        page.locator('#round-start').click()
        lesson=page.locator('#training-lesson-text')
        strip=page.locator('#training-lesson')
        bars=strip.locator('.lesson-stages i')
        expect(lesson).to_contain_text('1/4')
        expect(strip).to_have_attribute('data-step','turn')
        expect(bars).to_have_count(4)
        filled=lambda:bars.evaluate_all("nodes=>nodes.map(e=>getComputedStyle(e).backgroundColor)")
        before=filled()
        assert before[0]!=before[1] and len(set(before[1:]))==1,before
        board=page.locator('#board')
        expect(page.locator('#boost')).to_be_enabled()
        page.wait_for_function("() => qaControls.frame?.self?.alive")
        board.focus()
        expect(board).to_be_focused()
        accepted(page,lambda:page.keyboard.down('ArrowDown'),False,lambda command:command['angle']>1)
        page.keyboard.up('ArrowDown')
        expect(lesson).to_contain_text('3/4 · Коротко нажми',timeout=6500)
        expect(strip).to_have_attribute('data-step','boost')
        progress=filled()
        assert progress[0]==progress[1] and progress[2]==before[0] and progress[3]==before[1],progress
        boost=page.locator('#boost')
        if touch:
            dev=page.context.new_cdp_session(page)
            def down():
                boost.scroll_into_view_if_needed()
                expect(boost).to_be_enabled()
                pos=center(boost)
                hit=page.evaluate("p=>document.elementFromPoint(p.x,p.y)?.id",pos)
                assert hit=='boost',(hit,pos)
                dev.send('Input.dispatchTouchEvent',dict(type='touchStart',touchPoints=[{**pos,'id':21}]))
            def cancel():dev.send('Input.dispatchTouchEvent',dict(type='touchCancel',touchPoints=[]))
            def up():dev.send('Input.dispatchTouchEvent',dict(type='touchEnd',touchPoints=[]))
        else:
            def down():page.keyboard.down('Space')
            def cancel():page.locator('#leave').focus()
            def up():page.keyboard.up('Space')
        first=accepted(page,down,True)
        expect(lesson).to_contain_text('3/4 · Отпусти' if arena=='ice' else '3/4 · Теперь отпусти')
        accepted(page,cancel,False,lambda c:c['seq']>first['seq'])
        expect(lesson).to_contain_text('3/4 · Коротко нажми')
        if not touch:
            page.keyboard.up('Space')
            board.focus()
        second=accepted(page,down,True)
        expect(lesson).to_contain_text('3/4 · Отпусти' if arena=='ice' else '3/4 · Теперь отпусти')
        if arena=='ice':expect(lesson).to_contain_text('На льду')
        expect(lesson).not_to_contain_text('4/4')
        accepted(page,up,False,lambda c:c['seq']>second['seq'])
        expect(lesson).to_contain_text('4/4')
        expect(strip).to_have_attribute('data-step','hazard')
        finish=filled()
        assert finish[:3]==[progress[0]]*3 and finish[3]==before[0],finish
        assert page.evaluate('document.documentElement.scrollWidth===innerWidth')
        page.locator('#training-lesson-close').click()
        expect(strip).to_be_hidden()
        assert ops==['room','start-round']
        return dict(arena=arena,touch=touch,heldStillStepThree=True,cancelNotSuccess=True,releasedAndAccepted=True)

with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app('lesson-boost-fixture.mjs') as root:
    print(json.dumps([check(browser,root,'night',False),check(browser,root,'ice',True)]))
