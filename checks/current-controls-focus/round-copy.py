"""QA-16: local room, training and final copy at narrow/larger widths."""
import json
import os
from playwright.sync_api import sync_playwright,expect
from run import actor,app,join

def check(browser,origin,width):
    # The fixture has 18-second rounds. The lobby's release rules can still
    # describe 60 seconds; the admitted room must not invent a duration.
    goal='Собери больше еды до конца времени'
    training='Потренируй повороты и рывок. Наград за тренировку нет.'
    with actor(browser,origin,width) as (page,events):
        room=join(page,'RoundCopyGuest','timed')
        expect(page.locator('#overlay-text')).to_have_text(goal,timeout=650)
        expect(page.locator('#round-goal')).to_have_text(goal)
        page.locator('#round-start').click()
        page.wait_for_function('()=>qaControls.frame?.phase==="active"')
        assert page.evaluate('qaControls.frame.leftMs')<19000
        assert events==['room','start-round']
        assert page.locator('#room-code').inner_text()==room
    with actor(browser,origin,width) as (page,events):
        page.locator('#solo').click()
        expect(page.locator('#status')).to_have_text('В сети')
        expect(page.locator('#overlay-text')).to_have_text(training)
        expect(page.locator('#round-goal')).to_have_text(training)
        page.locator('#round-start').click()
        page.wait_for_function('()=>qaControls.frame?.phase==="active"')
        expect(page.locator('#round-goal')).to_have_text(training)
        page.wait_for_function('()=>qaControls.frame?.phase==="finished"',timeout=21000)
        expect(page.locator('#result-reward-note')).to_have_text('В этом режиме наград нет')
        assert events==['room','start-round']
    return {'engine':browser.version,'width':width,'noInventedDuration':True,'distinctTrainingCopy':True,'noTrainingRewards':True}

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,width in [('chromium',320),('webkit',768)]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app() as origin:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
