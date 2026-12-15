"""Loopback: cancel Quick once and open rooms, or stay when pairing wins."""
import json
import os
from playwright.sync_api import expect, sync_playwright
from run import app, actor


def check(browser,origin,width):
    with actor(browser,origin,width,touch=True) as (first,a), actor(browser,origin,1280) as (peer,b):
        def quick(page):
            with page.expect_response(lambda r:r.url==origin+'/room' and r.request.method=='POST') as admitted:
                page.locator('#quick').click()
            assert admitted.value.status==201
            return admitted.value.json()['room']
        first_room=quick(first)
        route=origin+'/room/'+first_room+'/leave-waiting'
        first.evaluate("room=>{window.qaControlsExpectedClosedStreams=new Set(['/room/'+room+'/stream'])}",first_room)
        button=first.locator('#quick-rooms')
        expect(button).to_be_visible()
        with first.expect_response(lambda r:r.url==route and r.request.method=='POST') as cancel:
            button.tap()
        assert cancel.value.status==200
        expect(first.locator('#room-directory summary')).to_be_focused()
        expect(first.locator('#room-directory')).to_have_attribute('open','')
        assert a==['room']
        second=quick(first)
        assert second!=first_room
        race=origin+'/room/'+second+'/leave-waiting'
        held=[]
        first.route(race,lambda request:held.append(request))
        with first.expect_request(lambda r:r.url==race and r.method=='POST'):
            button.tap()
        expect(button).to_have_attribute('aria-disabled','true')
        expect(first.locator('#quick-exit-status')).to_contain_text('Жду подтверждения')
        button.dispatch_event('click')
        assert len(held)==1
        assert quick(peer)==second
        with first.expect_response(lambda r:r.url==race) as refused:
            held[0].continue_()
        assert refused.value.status==409
        expect(first.locator('#lobby')).to_be_hidden()
        expect(button).to_be_hidden()
        assert a==['room','room'] and b==['room']
        return dict(engine=browser.version,width=width,openedRoomsOnlyAfterAck=True,sameQuickMatchOnRace=True,oneCancelPerClick=True)


if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,name,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
            with getattr(pw,kind).launch(executable_path=os.environ[name]) as browser,app() as origin:
                rows.append(check(browser,origin,width))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
