"""Loopback: incomplete directory rows must not claim an available, open place."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app

def check(browser,origin,baseline):
    with actor(browser,origin,1280) as (host,_),actor(browser,origin,390) as (guest,requests):
        host.locator('[name=nick]').fill('DirectorySeatQA')
        host.locator('#room-access').select_option('open')
        host.locator('#submit').click()
        expect(host.locator('#status')).to_have_text('В сети')
        room=host.locator('#room-code').inner_text()
        bad='ABCDEF' if room!='ABCDEF' else 'BCDEFG'
        path=origin+'/rooms'
        def replace_list(route):
            source=route.fetch(max_redirects=0)
            rows=source.json()['rooms']
            assert len(rows)==1 and rows[0]['code']==room
            full={**rows[0],'players':8,'capacity':8}
            incomplete={**rows[0],'code':bad,'host':'IncompleteRoom'}
            del incomplete['locked']
            del incomplete['players']
            route.fulfill(response=source,json={'rooms':[full,incomplete]})
        guest.route(path,replace_list)
        guest.locator('#room-directory summary').press('Enter')
        card=guest.locator(f'[data-room-code="{room}"]')
        malformed=guest.locator(f'[data-room-code="{bad}"]')
        expect(card).to_contain_text('Мест нет')
        if baseline:
            expect(malformed).to_contain_text('undefined/8')
            card.press('Enter')
            expect(guest.locator('#status')).to_have_text('В сети')
            assert requests==['room']
            return {'fullLabelStillSubmittedJoin':True,'incompleteRowRendered':True}
        expect(card).to_have_attribute('aria-disabled','true')
        expect(malformed).to_have_count(0)
        expect(guest.locator('#room-directory-status')).to_contain_text('Часть комнат не удалось загрузить')
        card.press('Enter')
        assert not requests
        guest.unroute(path)
        guest.locator('#refresh-room-directory').press('Enter')
        expect(card).to_contain_text('Открытая · войти')
        expect(guest.locator('#room-directory-status')).to_have_text('Комнат в списке: 1')
        card.press('Enter')
        expect(guest.locator('#status')).to_have_text('В сети')
        assert requests==['room']
        return {'fullRoomDidNotSubmitJoin':True,'incompleteRowHidden':True,'freshOpenRoomJoined':True}

if __name__=='__main__':
    with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app() as origin:
        print(json.dumps(check(browser,origin,os.getenv('QA_BASELINE')=='1')),flush=True)
