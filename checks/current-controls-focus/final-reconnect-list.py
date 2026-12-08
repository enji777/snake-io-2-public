"""A local browser temporarily loses its real SSE after seeing the final."""
import json, os
from contextlib import ExitStack
from urllib.request import Request, urlopen
from playwright.sync_api import expect, sync_playwright
from run import actor, app, join

with sync_playwright() as pw, pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser, app('keyboard-final-fixture.mjs') as origin:
    with actor(browser, origin, 320) as (page, events), ExitStack() as peers:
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
        for n in range(7):
            response=page.request.post(origin+'/room',data={'code':room,'nick':f'Партнёр{n+1}'})
            assert response.status==201
            token=response.json()['token']
            peers.enter_context(urlopen(Request(origin+'/room/'+room+'/stream',
                headers={'Authorization':'Bearer '+token}),timeout=4))
        page.wait_for_function('()=>qaControls.frame?.playersCount===8')
        page.locator('#round-start').click()
        results=page.locator('#round-results')
        expect(results.locator('li')).to_have_count(8, timeout=10000)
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
        assert events==['room','start-round'],events
        print(json.dumps({'chromium':browser.version,'width':320,'seats':8,'identicalRowsFocusScroll':True,
                          'sameSeat':True,'noRepeatedAdmissionOrStart':True}))
