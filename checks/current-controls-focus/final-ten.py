"""Actual round clock crosses ten seconds with a static, one-time text cue."""
import json
import os
from playwright.sync_api import sync_playwright,expect
from run import app,actor,join

with app() as origin,sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),headless=True,
                               args=['--no-proxy-server','--disable-dev-shm-usage'])
    with actor(browser,origin,1366) as (page,_):
        mode=page.locator('details.game-options>summary')
        mode.click()
        page.locator('#pref-reduce').check()
        page.locator('#pref-mute').check()
        mode.click()
        join(page,'FinalTen','timed')
        goal=page.locator('#round-goal')
        page.evaluate("""() => {
          window.ClockCue=[];const live=document.querySelector('#round-announcement');
          new MutationObserver(()=>{if(live.textContent)window.ClockCue.push(live.textContent)})
             .observe(live,{childList:true});
        }""")
        page.locator('#round-start').click()
        page.wait_for_function('()=>qaControls.frame?.phase==="active" && qaControls.frame.leftMs>10500')
        expect(goal).to_have_text('Собери больше еды до конца времени')
        expect(page.locator('#round-clock')).to_have_attribute('role','timer')
        expect(page.locator('#round-clock')).to_have_attribute('aria-live','off')
        page.locator('#board').focus()
        directions=['ArrowRight','ArrowDown','ArrowLeft','ArrowUp']
        # Keep the one ordinary guest alive while the real server advances.
        for n in range(63):
            if page.evaluate('qaControls.frame?.phase==="finished"'):break
            key=directions[n%4]
            page.keyboard.down(key);page.wait_for_timeout(270);page.keyboard.up(key)
            if n==36:
                expect(goal).to_have_text('Последние 10 секунд')
                assert page.evaluate('ClockCue.filter(s=>s==="Последние секунды раунда.").length')==1
        expect(page.locator('#round-results li')).to_have_count(1,timeout=6000)
        expect(goal).to_have_text('Раунд завершён')
        cues=page.evaluate('ClockCue')
        assert cues[0]=='Последние секунды раунда.' and len(cues)==2 and cues[1].startswith('Итоги раунда'),cues
        assert page.evaluate('qaControls.frame.phase==="finished"')
    print(json.dumps({'chromium':browser.version,'view':1366,'serverTimedThreshold':True,
                      'oneDeadlineCue':True,'normalFinalCue':True,'mutedReducedEffects':True}))
    browser.close()
