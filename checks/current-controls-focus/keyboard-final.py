"""QA-16/17: tab into and scroll a real eight-player final at 320 CSS px."""
import json
import os
from contextlib import ExitStack
from urllib.request import Request, urlopen
from playwright.sync_api import sync_playwright,expect
from run import app,actor,join

def check(pw,browser,origin):
    others=pw.request.new_context()
    try:
        with actor(browser,origin,320) as (page,events), ExitStack() as peers:
            room=join(page,'ХозяинМатча')
            headers_list=[]
            for n in range(7):
                response=others.post(origin+'/room',data={'code':room,'nick':f'Соперник{n+1}'},timeout=5000)
                assert response.status==201
                seat=response.json()
                headers={'Authorization':'Bearer '+seat['token']}
                headers_list.append(headers)
                stream=peers.enter_context(urlopen(Request(origin+'/room/'+room+'/stream',
                    headers=headers),timeout=4))
                assert stream.status==200
            ready=page.locator('#waiting-roster-list li[data-seat-state=ready]')
            def ready_all(round_number):
                for headers in headers_list:
                    response=others.post(origin+'/room/'+room+'/ready',headers=headers,
                                         data={'round':round_number,'ready':True},timeout=4500)
                    assert response.status==200,response.status
                if round_number==0:expect(ready).to_have_count(7,timeout=4500)
            page.wait_for_function('()=>qaControls.frame?.playersCount===8')
            ready_all(0)
            page.locator('#round-start').click()
            page.wait_for_function('()=>qaControls.frame?.phase==="active"')
            board=page.locator('#board');board.focus()
            result=page.locator('#round-results')
            expect(result.locator('li')).to_have_count(8,timeout=14000)
            expect(board).to_be_focused()
            assert result.evaluate('e=>e.scrollHeight>e.clientHeight'), 'fixture must overflow'
            page.keyboard.press('Tab')
            expect(result).to_be_focused()
            assert result.evaluate('e=>e.scrollTop')==0
            top=page.evaluate('scrollY')
            page.keyboard.press('PageDown')
            assert result.evaluate('e=>e.scrollTop')>0
            assert page.evaluate('scrollY')==top
            page.keyboard.press('End')
            page.wait_for_function("()=>{const e=document.querySelector('#round-results');return e.scrollTop+e.clientHeight>=e.scrollHeight-1}")
            page.keyboard.press('Home')
            page.wait_for_function("()=>document.querySelector('#round-results').scrollTop===0")
            # Result actions still follow the list in normal tab order.
            assert result.get_attribute('aria-label')=='Итоги раунда'
            page.keyboard.press('Tab')
            expect(page.locator('#open-guest-next-profile')).to_be_focused()
            page.keyboard.press('Tab')
            restart=page.locator('#round-start')
            expect(restart).to_be_focused()
            page.keyboard.press('Enter')
            expect(board).to_be_focused()
            assert events==['room','start-round','start-round'],events
            expect(result).to_be_hidden()
            return {'engine':browser.version,'width':320,'seats':8,'focusAndScroll':True,'sameRoomReplay':True}
    finally:
        others.dispose()

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind in os.getenv('QA_ENGINES','chromium,webkit').split(','):
            args={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else ({'executable_path':os.environ['QA_WEBKIT']} if os.getenv('QA_WEBKIT') else {})
            with getattr(pw,kind).launch(**args) as browser,app('keyboard-final-fixture.mjs') as origin:
                rows.append(check(pw,browser,origin))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
