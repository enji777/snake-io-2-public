"""One real timed round pairs live guidance with frozen postmatch scores."""
import json,os,re
from playwright.sync_api import expect,sync_playwright
from run import actor,app,join,safe_heading,result_list

with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app('pickup-fixture.mjs') as origin:
    with actor(browser,origin,320,True) as (first,a),actor(browser,origin,1280) as (second,b):
        room=join(first,'MatchScreenOne',touch=True)
        join(second,'MatchScreenTwo',friend=room)
        expect(first.locator('#waiting-roster-list li')).to_have_count(2)
        expect(first.locator('#waiting-roster-list .waiting-roster-link')).to_have_count(0)
        with first.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/start-round')) as started:
            first.locator('#round-start').tap()
        assert started.value.status==200,started.value.status
        for p in (first,second):
            p.wait_for_function('()=>qaControls.frame?.phase==="active" && qaControls.frame.self?.alive')
            safe_heading(p)
        scores=first.locator('#scores')
        expect(scores.locator('.score-chase')).to_be_visible(timeout=2000)
        scores.focus()
        pulse=scores.locator('.score-chase').inner_text()
        assert pulse
        for p in (first,second):
            expect(p.locator('#round-results li')).to_have_count(2,timeout=14000)
            expect(p.locator('#scores .score-chase')).to_have_count(0)
            mine=p.locator('#round-results li.result-own').inner_text()
            peer=p.locator('#round-results li:not(.result-own)').inner_text()
            score=lambda row:int(re.search(r'(\d+) ед\.$',row).group(1))
            s,t=score(mine),score(peer)
            label=f'Отрыв: {s-t} ед.' if s>t else f'До равенства с лидером: {t-s} ед.' if t>s else f'У лидеров по {s} ед.'
            expect(p.locator('#result-context')).to_contain_text(label)
            assert p.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
            expect(p.locator('#room-code')).to_have_text(room)
        assert result_list(first)==result_list(second)
        expect(scores).to_be_focused()
        assert a==['room','start-round'] and b==['room']
        print(json.dumps(dict(browser=browser.version,widths=[320,1280],liveCue=True,
                              frozenFinalGap=True,sameFinal=True,focusKept=True)))
