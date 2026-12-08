"""Loopback: a successful reply is not a visible ready state without a matching game frame."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app,join

def check(browser,root,baseline):
    with actor(browser,root,1280) as (host,_),actor(browser,root,390) as (guest,events):
        room=join(host,'ReadyConfirmHost')
        join(guest,'ReadyConfirmPeer',friend=room)
        roster=host.locator('#waiting-roster-list li').filter(has_text='ReadyConfirmPeer')
        toggle=guest.locator('#room-ready-toggle')
        cue=guest.locator('#room-ready-status')
        path=root+'/room/'+room+'/ready'
        posts=[]
        guest.on('request',lambda r:posts.append(r.method) if r.url==path else None)
        guest.route(path,lambda route:route.fulfill(status=200,json={'ok':True}))
        toggle.press('Enter')
        expect(toggle).to_have_attribute('aria-disabled','true')
        if not baseline:expect(cue).to_contain_text('Подтверждаю готовность')
        expect(toggle).to_have_attribute('aria-disabled','false',timeout=4600)
        expect(toggle).to_have_attribute('aria-pressed','false')
        expect(toggle).to_be_focused()
        expect(roster.locator('.waiting-roster-ready')).to_have_text('Не готов')
        assert posts==['POST']
        if baseline:
            expect(cue).to_contain_text('Пока никто не отметил')
            return {'unconfirmedReadySilentlyReenabled':True}
        expect(cue).to_contain_text('Не удалось подтвердить готовность')
        guest.unroute(path)
        toggle.press('Enter')
        expect(toggle).to_have_attribute('aria-pressed','true')
        expect(roster.locator('.waiting-roster-ready')).to_have_text('Готов')
        expect(cue).to_contain_text('Готовы: ReadyConfirmPeer')
        expect(toggle).to_be_focused()
        assert posts==['POST','POST'] and events==['room']
        return {'pendingExplained':True,'unconfirmedReadyExplained':True,'manualRetryOnly':True,'sameSeatAndFocus':True}

if __name__=='__main__':
    with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app() as root:
        print(json.dumps(check(browser,root,os.getenv('QA_BASELINE')=='1')),flush=True)
