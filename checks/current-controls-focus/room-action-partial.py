"""Loopback: incomplete start and respawn replies do not confirm or steal focus."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app,join,frame

def start(browser,origin,baseline):
    with actor(browser,origin,390) as (p,events),actor(browser,origin,1280) as (peer,peer_events):
        p.set_viewport_size({'width':320,'height':480})
        room=join(p,'StartPartialQA')
        join(peer,'PeerPartialQA',friend=room)
        path=origin+'/room/'+room+'/start-round'
        p.route(path,lambda route:route.fulfill(status=200,json={}))
        button=p.locator('#round-start')
        button.focus()
        with p.expect_response(lambda r:r.url==path):p.keyboard.press("Enter")
        expect(button).to_be_enabled()
        if not baseline:expect(button).to_be_focused(timeout=650)
        assert p.evaluate('qaControls.frame.phase')=='waiting' and events==['room','start-round']
        status=p.locator('#status')
        if baseline:
            expect(status).to_have_text('В сети')
            return {'partialStartHadNoUncertaintyNotice':True}
        expect(status).to_contain_text('Нет ответа на запуск')
        expect(p.locator('#round-start-cue')).to_have_text(status.inner_text(),timeout=650)
        expect(p.locator('#round-start-cue')).to_be_visible()
        expect(button).to_have_accessible_description('Подключены: 2 из 2. '+status.inner_text())
        p.unroute(path)
        p.route(path,lambda route:route.fulfill(status=503,json={'error':'server_draining'}))
        with p.expect_response(lambda r:r.url==path):p.keyboard.press("Enter")
        expect(p.locator('#round-start-cue')).to_have_text('Сервер завершает текущие матчи. Новые раунды пока недоступны.')
        expect(button).to_be_focused()
        assert p.evaluate('qaControls.frame.phase')=='waiting'
        p.unroute(path)
        p.keyboard.press("Enter")
        peer.wait_for_function('()=>qaControls.frame?.phase==="active"')
        expect(status).to_have_text('В сети')
        expect(p.locator('#board')).to_be_focused()
        expect(p.locator('#round-start-cue')).to_be_hidden()
        assert events==['room','start-round','start-round','start-round'] and peer_events==['room']
        return {'partialStartExplained':True,'serverRefusedExplained':True,'explicitKeyboardRetryStartedSameRoom':True}

def respawn(browser,origin,baseline):
    with actor(browser,origin,390) as (p,events):
        p.set_viewport_size({'width':320,'height':480})
        room=join(p,'RespawnPartialQA','sandbox')
        path=origin+'/room/'+room+'/respawn'
        button=p.locator('#respawn')
        state=frame(p)
        if state and state['self']['alive']:
            x,y=state['self']['x'],state['self']['y']
            w,h=state['world']['width'],state['world']['height']
            _,direction=min((x,'ArrowLeft'),(w-x,'ArrowRight'),(y,'ArrowUp'),(h-y,'ArrowDown'))
            p.locator('#board').focus();p.keyboard.press(direction);p.keyboard.down('Space')
        expect(button).to_be_visible(timeout=14000)
        p.keyboard.up('Space')
        posts=[]
        p.on('request',lambda r:posts.append(r.method) if r.url==path else None)
        p.route(path,lambda route:route.fulfill(status=200,json={}))
        button.focus()
        with p.expect_response(lambda r:r.url==path):p.keyboard.press("Enter")
        expect(button).to_be_enabled()
        if not baseline:expect(button).to_be_focused(timeout=650)
        status=p.locator('#status')
        if baseline:
            expect(status).to_have_text('В сети')
            return {'partialRespawnHadNoUncertaintyNotice':True}
        expect(status).to_contain_text('Нет ответа на возрождение')
        expect(p.locator('#respawn-cue')).to_have_text(status.inner_text(),timeout=650)
        expect(p.locator('#respawn-cue')).to_be_visible()
        expect(button).to_have_accessible_description(status.inner_text())
        expect(button).to_be_visible()
        assert posts==['POST']
        p.unroute(path)
        p.route(path,lambda route:route.fulfill(status=409,json={'error':'round_in_progress'}))
        with p.expect_response(lambda r:r.url==path):p.keyboard.press("Enter")
        expect(p.locator('#respawn-cue')).to_have_text('Не удалось возродиться. Попробуй ещё раз.')
        expect(button).to_be_focused()
        assert not p.evaluate('qaControls.frame.self.alive')
        p.unroute(path)
        for status_code,error,message in [
            (429,'respawn_rate','Слишком быстро. Подожди секунду перед повтором.'),
            (409,'already_alive','Змейка уже вернулась. Жду обновления арены.'),
        ]:
            p.route(path,lambda route:route.fulfill(status=status_code,json={'error':error}))
            with p.expect_response(lambda r:r.url==path):p.keyboard.press("Enter")
            expect(p.locator('#respawn-cue')).to_have_text(message)
            expect(button).to_be_focused()
            assert p.evaluate('qaControls.frame.self.alive') is False
            p.unroute(path)
        p.keyboard.press("Enter")
        p.wait_for_function('()=>qaControls.frame?.self?.alive===true',timeout=4500)
        expect(status).to_have_text('В сети')
        expect(p.locator('#board')).to_be_focused()
        expect(p.locator('#respawn-cue')).to_be_hidden()
        assert posts==['POST']*5 and events==['room']
        return {'partialRespawnExplained':True,'respawnRefusedExplained':True,'explicitKeyboardRetryRestoredSameSeat':True}

if __name__=='__main__':
    with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app() as origin:
        baseline=os.getenv('QA_BASELINE')=='1'
        print(json.dumps(start(browser,origin,baseline)|respawn(browser,origin,baseline)),flush=True)
