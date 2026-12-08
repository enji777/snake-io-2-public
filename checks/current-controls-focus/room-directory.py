"""Two rendered browser clients join open and protected rooms on loopback."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app,result_list

PASSWORD='local-room-door-7196'

def check(browser,origin,width,touch):
    with actor(browser,origin,1280) as (host,host_events),actor(browser,origin,width,touch) as (peer,peer_events):
        def act(locator):
            locator.tap() if touch else locator.click()
        def create(name,access):
            host.locator('[name=nick]').fill(name)
            host.locator('#room-name').fill(name)
            host.locator('#room-access').select_option(access)
            if access=='password':host.locator('#room-password').fill(PASSWORD)
            host.locator('#submit').click()
            expect(host.locator('#lobby')).to_be_hidden()
            expect(host.locator('#status')).to_have_text('В сети')
            return host.locator('#room-code').inner_text()
        open_code=create('Клуб Иней','open')
        act(peer.locator('#room-directory summary'))
        row=peer.locator(f'[data-room-code="{open_code}"]')
        expect(row).to_contain_text('Клуб Иней')
        expect(row).to_contain_text('Открытая · войти')
        assert peer.evaluate('innerWidth===document.documentElement.scrollWidth')
        assert row.bounding_box()['height']>=44
        act(row)
        expect(peer.locator('#lobby')).to_be_hidden()
        expect(peer.locator('#status')).to_have_text('В сети')
        expect(peer.locator('#room-code')).to_have_text(open_code)
        expect(host.locator('#waiting-roster-list li')).to_have_count(2)
        for page in [host,peer]:
            page.evaluate("r=>{window.qaControlsExpectedClosedStreams=new Set(['/room/'+r+'/stream']);}",open_code)
        act(peer.locator('#leave'))
        expect(peer.locator('#lobby')).to_be_visible()
        host.locator('#leave').click()
        expect(host.locator('#lobby')).to_be_visible()

        locked_code=create('Клуб Лёд','password')
        expect(host.locator('#room-password')).to_have_value('')
        act(peer.locator('#refresh-room-directory'))
        row=peer.locator(f'[data-room-code="{locked_code}"]')
        expect(row).to_contain_text('Нужен пароль')
        expect(peer.locator(f'[data-room-code="{open_code}"]')).to_have_count(0)
        act(row)
        password=peer.locator('#room-password')
        expect(password).to_be_focused()
        target=peer.locator('#room-password-target')
        expect(target).to_be_visible(timeout=1600)
        expect(target).to_contain_text('Клуб Лёд · '+locked_code)
        expect(password).to_have_accessible_description('Выбрана комната: Клуб Лёд · '+locked_code+' Попроси пароль у хозяина комнаты.')
        expect(peer.locator('#friend-code-note')).to_have_text('Введи пароль комнаты, затем нажми «Войти в комнату».')
        password.fill('discard-this-when-cleared')
        act(peer.locator('#clear-friend-code'))
        expect(target).to_be_hidden()
        expect(password).to_have_value('')
        expect(peer.locator('#room-password-target bdi')).to_have_text('')
        act(row)
        expect(password).to_be_focused()
        expect(target).to_contain_text('Клуб Лёд · '+locked_code)
        assert peer_events==['room','leave'],peer_events
        peer.evaluate("""()=>{const p=document.querySelector('#room-password'),original=p.focus;
          window.passwordRefocus=[];
          p.focus=function(...args){window.passwordRefocus.push({readOnly:p.readOnly,disabled:p.disabled});return original.apply(this,args);};
        }""")
        password.fill('wrong-local-secret')
        act(peer.locator('#submit'))
        expect(peer.locator('#lobby-status')).to_have_text('Пароль не подошёл. Попробуй ещё раз.')
        expect(password).to_have_value('')
        expect(password).to_be_focused()
        assert peer.evaluate('window.passwordRefocus')==[{'readOnly':False,'disabled':False}],peer.evaluate('window.passwordRefocus')
        expect(host.locator('#waiting-roster-list li')).to_have_count(1)
        password.fill(PASSWORD)
        act(peer.locator('#submit'))
        expect(peer.locator('#lobby')).to_be_hidden()
        expect(peer.locator('#status')).to_have_text('В сети')
        expect(peer.locator('#room-code')).to_have_text(locked_code)
        expect(host.locator('#waiting-roster-list li')).to_have_count(2)
        assert PASSWORD not in peer.url and PASSWORD not in host.url
        expect(password).to_have_value('')
        expect(host.locator('#waiting-roster-list .waiting-roster-link')).to_have_count(0)
        with host.expect_response(lambda r:r.url.endswith('/start-round') and r.request.method=='POST') as started:
            host.locator('#round-start').click()
        assert started.value.status==200
        def catalogue_phase():
            records=host.request.get(origin+'/rooms').json()['rooms']
            return next(r['phase'] for r in records if r['code']==locked_code)
        assert catalogue_phase()=='busy'
        for page in [host,peer]:
            expect(page.locator('#round-results li')).to_have_count(2,timeout=9000)
        assert result_list(host)==result_list(peer)
        assert catalogue_phase()=='joinable'
        assert host_events==['room','leave','room','start-round']
        assert peer_events==['room','leave','room','room']
        return dict(engine=browser.version,width=width,touch=touch,openJoined=True,
                    passwordRequired=True,wrongDenied=True,rightJoined=True,noDuplicateSeat=True,sameFinal=True,busyWhilePlaying=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,width in [('chromium',320),('webkit',1280)]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app('room-directory-fixture.mjs') as origin:
                rows.append(check(browser,origin,width,kind=='chromium'))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
