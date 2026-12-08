"""A real 320-px Chromium player joining eighth can still see their score."""
import json
import os
from playwright.sync_api import sync_playwright,expect
from run import app,actor,join

with app() as origin,sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),headless=True,
                               args=['--no-proxy-server','--disable-dev-shm-usage'])
    others=pw.request.new_context()
    try:
        seats=[]
        room=None
        for index in range(7):
            body={'nick':'Соперник '+str(index+1)}
            body.update({'code':room} if room else {'mode':'timed','arena':'ice'})
            result=others.post(origin+'/room',data=body,max_redirects=0,timeout=5000)
            assert result.status==201
            seat=result.json()
            room=seat['room']
            seats.append(seat['id'])
        assert len(set(seats))==7
        with actor(browser,origin,320,touch=True) as (page,_):
            join(page,'ВосьмойИгрок',friend=room,touch=True)
            page.wait_for_function('()=>qaControls.frame?.playersCount===8 && qaControls.frame?.phase==="waiting"')
            roster=page.locator('#waiting-roster')
            expect(roster.locator('#waiting-roster-title')).to_have_text('В комнате: 8')
            expect(roster.locator('li')).to_have_count(8)
            expect(roster.get_by_text('ВосьмойИгрок',exact=True)).to_be_visible()
            scores=page.locator('#scores')
            expect(scores.locator('li')).to_have_count(8)
            own=scores.locator('li.score-own')
            expect(own).to_have_count(1)
            expect(own).to_have_text('Ты: 0')
            expect(scores.locator('li').first).to_have_class('score-own')
            expect(scores.locator('li').nth(1)).to_contain_text('Соперник 1')
            expect(scores.locator('li').last).to_contain_text('Соперник 7')
            # This is about what fits inside the clipped list on short phones.
            scores.scroll_into_view_if_needed()
            assert own.evaluate('''el=>{
              const a=el.getBoundingClientRect(),b=el.parentElement.getBoundingClientRect();
              return a.top>=b.top-1&&a.bottom<=b.bottom+1&&a.right<=b.right+1;
            }''')
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
            page.set_viewport_size({'width':844,'height':390})
            expect(own).to_have_text('Ты: 0')
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        print(json.dumps({'chromium':browser.version,'view':320,'seats':8,'ownPinned':True,
                          'allSevenOtherSeats':True,'inClippedScoreboard':True,'landscape':844}))
    finally:
        others.dispose();browser.close()
