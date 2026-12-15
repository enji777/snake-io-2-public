"""A local browser temporarily loses its real SSE after seeing the final."""
import json, os, re
from contextlib import ExitStack
from urllib.request import Request, urlopen
from playwright.sync_api import expect, sync_playwright
from run import actor, app, join

def check(browser,origin,width):
    with actor(browser, origin, width) as (page, events), ExitStack() as peers:
        page.evaluate("""() => {
          const original = window.fetch;
          window.finalProbe = {block:false, attempts:0};
          window.fetch = (input, init) => {
            if (typeof input !== 'string' || !input.endsWith('/stream')) return original(input, init);
            const probe=window.finalProbe;
            probe.attempts++;
            if (probe.block) return Promise.reject(new Error('fixture stream temporarily interrupted'));
            probe.ongoing=new AbortController();
            return original(input,{...init,signal:AbortSignal.any([init.signal,probe.ongoing.signal])});
          };
        }""")
        room = join(page,'ФиналТеста')
        peer,_=peers.enter_context(actor(browser,origin,780))
        assert join(peer,'Ш'*16+'0Щ',friend=room)==room
        for n in range(6):
            response=page.request.post(origin+'/room',data={'code':room,'nick':'Ш'*16+str(n+1)+'Щ'})
            assert response.status==201
            token=response.json()['token']
            peers.enter_context(urlopen(Request(origin+'/room/'+room+'/stream',
                headers={'Authorization':'Bearer '+token}),timeout=4))
        page.wait_for_function('()=>qaControls.frame?.playersCount===8')
        expect(page.locator('#round-start-roster-note')).to_contain_text('Подключены: 8 из 8.')
        with page.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/start-round')) as reply:
            page.locator('#round-start').click()
        assert reply.value.status==200,reply.value.text()
        results=page.locator('#round-results')
        expect(results.locator('li')).to_have_count(8, timeout=10000)
        expect(page.locator('#result-own-score')).to_have_text(re.compile(r'^Твой счёт: \d+ ед\.$'))
        button=page.locator('#result-own-row')
        own=results.locator('.result-own')
        expect(button).to_be_visible()
        button.focus()
        page.keyboard.press('Enter')
        expect(own).to_be_focused()
        assert own.evaluate('''r=>{
          const inner=r.getBoundingClientRect(), outer=r.parentElement.getBoundingClientRect();
          return inner.top>=outer.top-1&&inner.bottom<=outer.bottom+1;
        }''')
        results.focus()
        earlier=results.evaluate("""el=>{
          el.scrollTop=el.scrollHeight;
          window.finalProbe.rows=Array.from(el.children);
          return {scroll:el.scrollTop, text:el.innerText, resume:sessionStorage.getItem('snake.resume.v1')};
        }""")
        assert earlier['scroll']>0
        page.evaluate("""room=>{
          window.qaControlsExpectedClosedStreams=new Set(['/room/'+room+'/stream']);
          window.finalProbe.block=true;
          window.finalProbe.ongoing.abort();
        }""",room)
        expect(page.locator('#status')).to_have_text('Переподключаюсь…')
        expect(page.locator('#round-start')).to_be_hidden()
        def verify_results():
            got=results.evaluate("""el=>({
              scroll:el.scrollTop,text:el.innerText,resume:sessionStorage.getItem('snake.resume.v1'),
              rows:Array.from(el.children).every((e,i)=>e===window.finalProbe.rows[i])})""")
            assert got=={**earlier,'rows':True}, {k:v for k,v in got.items() if k!='resume'}
            expect(results).to_be_focused()
        verify_results()
        page.evaluate('window.finalProbe.block=false')
        expect(page.locator('#round-start')).to_be_visible(timeout=6500)
        expect(page.locator('#status')).to_have_text('В сети')
        assert page.evaluate('window.finalProbe.attempts')>=2
        verify_results()
        cue=page.locator('#room-ready-status')
        expect(cue).to_have_text('К новому раунду готовы: 0 из 8')
        peer_ready=peer.locator('#room-ready-toggle')
        peer_ready.press('Enter')
        expect(peer_ready).to_have_attribute('aria-pressed','true')
        expect(cue).to_have_text('К новому раунду готовы: 1 из 8')
        verify_results()
        ready=page.locator('#room-ready-toggle')
        ready.press('Enter')
        expect(ready).to_have_attribute('aria-pressed','true')
        expect(ready).to_be_focused()
        expect(cue).to_have_text('К новому раунду готовы: 2 из 8')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        assert events==['room','start-round'],events
        print(json.dumps({'engine':browser.browser_type.name,'version':browser.version,'width':width,'seats':8,'identicalRowsFocusScroll':True,
                          'sameSeat':True,'noRepeatedAdmissionOrStart':True,'compactNextRoundReady':True}))


if __name__=='__main__':
    with sync_playwright() as pw:
        for engine,env,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
            if engine=='webkit' and env not in os.environ:
                continue
            with getattr(pw,engine).launch(executable_path=os.environ[env]) as browser,app('keyboard-final-fixture.mjs') as origin:
                check(browser,origin,width)
