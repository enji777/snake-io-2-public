"""One loopback timed round: exposed timer semantics follow the real phase."""
import json,os,re
from playwright.sync_api import expect,sync_playwright
from run import actor,app,join

with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app('keyboard-final-fixture.mjs') as origin:
    with actor(browser,origin,320,True) as (page,events):
        join(page,'ClockPhase',touch=True)
        clock=page.locator('#round-clock')
        bar=page.locator('#round-bar')
        expect(clock).to_have_text('Раунд 1')
        waiting=bar.aria_snapshot()
        page.locator('#round-start').tap()
        expect(clock).to_have_text(re.compile(r'^0:\d\d$'))
        active=bar.aria_snapshot()
        expect(clock).to_have_text('Итоги')
        finished=bar.aria_snapshot()
        assert 'timer "Оставшееся время"' in active,active
        if os.getenv('QA_BASELINE')=='1':
            assert all('timer "Оставшееся время"' in x for x in (waiting,finished)),(waiting,finished)
        else:
            assert 'timer' not in waiting and 'Раунд 1' in waiting,waiting
            assert 'timer' not in finished and 'Итоги' in finished and 'Раунд завершён' in finished,finished
        assert events==['room','start-round'],events
        print(json.dumps({'chromium':browser.version,'width':320,'waiting':waiting,'active':active,'finished':finished},ensure_ascii=False))
