"""Loopback: never imply server confirmed a Quick cancellation from an incomplete reply."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app

def check(browser,root,baseline):
    rows=[]
    for mask in (True,False):
        with actor(browser,root,390) as (p,events):
            p.locator('#quick').click()
            expect(p.locator('#status')).to_have_text('В сети')
            expect(p.locator('#leave')).to_have_text('Отменить поиск')
            room=p.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1')).room")
            p.evaluate("r=>{window.qaControlsExpectedClosedStreams=new Set(['/room/'+r+'/stream']);}",room)
            path=root+'/room/'+room+'/leave'
            if mask:
                p.route(path,lambda route:route.fulfill(status=200,json={}))
            p.locator('#leave').click()
            expect(p.locator('#lobby')).to_be_visible()
            cue=p.locator('#lobby-status')
            if mask and not baseline:
                expect(cue).to_contain_text('Сервер не подтвердил отмену поиска')
            else:expect(cue).to_be_empty()
            assert p.evaluate("sessionStorage.getItem('snake.resume.v1')")==None
            assert events==['room','leave'],events
            rows.append({'masked':mask,'manualExit':True,'posts':events.count('leave'),'notice':cue.inner_text()})
    return rows

if __name__=='__main__':
    with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app() as root:
        print(json.dumps(check(browser,root,os.getenv('QA_BASELINE')=='1'),ensure_ascii=False),flush=True)
