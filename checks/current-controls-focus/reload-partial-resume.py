"""Loopback browser-only simulation of an incomplete successful reply."""
import json, os
from playwright.sync_api import expect, sync_playwright
from run import accepted, actor, app, join

def check(browser,origin,baseline):
    with actor(browser,origin,390) as (page,events):
        room=join(page,'ResumeReplyQA','sandbox')
        seat=page.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1'))")
        assert room==seat['room']
        route_path=origin+'/room/'+room+'/resume'
        requests=[]
        stream_requests=[]
        page.on("request", lambda r: stream_requests.append(1) if r.url==origin+"/room/"+room+"/stream" else None)
        def missing_members(route):
            requests.append(1)
            route.fulfill(status=200,json=seat)
        page.route(route_path,missing_members)
        page.reload(wait_until='domcontentloaded')
        if baseline:
            expect(page.locator('#lobby-status')).to_have_text('Игровая сессия истекла. Создай комнату или начни новый поиск.')
            assert page.evaluate("sessionStorage.getItem('snake.resume.v1')")==None
            assert stream_requests==[1]
            return {'incompleteReplyOpenedUnusableStream':True,'rememberedSeatLost':True,'resumePosts':len(requests)}
        expect(page.locator('#lobby-status')).to_have_text('Не удалось вернуть связь с прежней комнатой.')
        expect(page.locator('#lobby')).to_be_visible()
        expect(page.locator('#game')).to_be_hidden()
        expect(page.locator('#submit')).to_be_enabled()
        assert len(requests)==1 and not stream_requests
        assert page.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1'))")==seat
        page.unroute(route_path)
        page.reload(wait_until='domcontentloaded')
        expect(page.locator('#status')).to_have_text('В сети',timeout=6500)
        expect(page.locator('#room-code')).to_have_text(room)
        assert page.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1'))")==seat
        page.locator('#board').focus()
        accepted(page,lambda:page.keyboard.press('ArrowDown'),False)
        assert events==['room','resume','resume'],events
        return {'incompleteReplyStayedInLobby':True,'noAutomaticReplay':True,'laterReloadRestoredSameSeat':True,'serverAcknowledgedInput':True}

if __name__=='__main__':
    with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM')) as browser,app() as origin:
        print(json.dumps(check(browser,origin,os.getenv('QA_BASELINE')=='1')),flush=True)
