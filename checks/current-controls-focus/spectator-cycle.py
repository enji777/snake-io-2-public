"""Loopback: manually cycle cameras, retain focus and target on SSE reconnect."""
import json
import os
import re
from contextlib import ExitStack
from playwright.sync_api import expect, sync_playwright
from run import app, actor, join

WRAP = """() => {
 const raw=window.fetch;
 window.watchProbe={attempts:0,block:false};
 window.fetch=(input,init)=>{
  if(typeof input!=='string'||!input.endsWith('/stream'))return raw(input,init);
  const probe=window.watchProbe;probe.attempts++;
  if(probe.block)return Promise.reject(new Error('local stream held'));
  probe.abort=new AbortController();
  return raw(input,{...init,signal:AbortSignal.any([init.signal,probe.abort.signal])}).then(response=>{
   if(!response.ok||!response.body)return response;
   const decoder=new TextDecoder(),encoder=new TextEncoder();
   let pending='',heldFinal=false;
   const body=response.body.pipeThrough(new TransformStream({async transform(value,controller){
    pending+=decoder.decode(value,{stream:true});
    for(let i;(i=pending.indexOf('\\n\\n'))>=0;){
     const event=pending.slice(0,i+2);pending=pending.slice(i+2);
     if(!heldFinal&&event.startsWith('event: snapshot\\ndata: ')){
      const frame=JSON.parse(event.slice('event: snapshot\\ndata: '.length));
      if(frame.round?.phase==='finished'){
       heldFinal=true;
       const settling={...frame,round:{...frame.round,phase:'settling',ranking:[]}};
       controller.enqueue(encoder.encode('event: snapshot\\ndata: '+JSON.stringify(settling)+'\\n\\n'));
       await new Promise(resolve=>setTimeout(resolve,1000));
      }
     }
     controller.enqueue(encoder.encode(event));
    }
   }}));
   return new Response(body,{status:response.status,headers:response.headers});
  });
 };
}"""

def check(browser,origin,width):
    with ExitStack() as stack:
        page,events=stack.enter_context(actor(browser,origin,width,touch=True))
        page.evaluate(WRAP)
        room=join(page,'ObserveFirst')
        peers=[]
        for nick in ['FarSurvivor','WestSurvivor','EastSurvivor']:
            peer,_=stack.enter_context(actor(browser,origin,1280))
            assert join(peer,nick,friend=room)==room
            peers.append(peer)
        page.wait_for_function('()=>qaControls.frame?.playersCount===4')
        inputs=[]
        page.on('request',lambda r:inputs.append(r.url) if r.method=='POST' and r.url.endswith('/input') else None)
        expect(page.locator('#round-start-roster-note')).to_contain_text('Подключены: 4 из 4.')
        with page.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/start-round')) as reply:
            page.locator('#round-start').click()
        assert reply.value.status==200,reply.value.text()
        overlay=page.locator('#overlay')
        expect(overlay).to_have_class('overlay is-spectating')
        note=page.locator('#spectator-watch')
        prev,next_=[page.locator('#spectator-'+part) for part in ['prev','next']]
        score=page.locator('#spectator-score')
        def check_score(name):
            score_band=dict(FarSurvivor=1,WestSurvivor=2,EastSurvivor=3)[name.removeprefix('Смотришь: ')]
            expect(score).to_have_text(re.compile(r'^Счёт змейки: '+str(score_band)+r'\d{2} ед\.$'))
            assert page.evaluate('document.documentElement.scrollWidth===innerWidth')
        names=[note.inner_text()]
        check_score(names[0])
        for _ in range(2):
            next_.click()
            names.append(note.inner_text())
            check_score(names[-1])
        assert len(set(names))==3,names
        page.locator('#board').focus()
        page.keyboard.press('ArrowRight')
        expect(note).to_have_text(names[0])
        page.keyboard.press('ArrowLeft')
        expect(note).to_have_text(names[2])
        prev.click()
        expect(note).to_have_text(names[1])
        next_.focus()
        sent=len(inputs)
        page.evaluate("""room=>{
          window.qaControlsExpectedClosedStreams=new Set(['/room/'+room+'/stream']);
          window.watchProbe.block=true;window.watchProbe.abort.abort();
        }""",room)
        expect(note).to_have_text(names[1].replace('Смотришь: ','Последняя камера: '))
        expect(score).to_be_hidden()
        expect(next_).to_have_attribute('aria-disabled','true')
        expect(next_).to_be_focused()
        page.keyboard.press('Enter')
        expect(note).to_have_text(names[1].replace('Смотришь: ','Последняя камера: '))
        page.evaluate('window.watchProbe.block=false')
        expect(note).to_have_text(names[1],timeout=6000)
        check_score(names[1])
        expect(next_).to_have_attribute('aria-disabled','false')
        expect(next_).to_be_focused()
        page.keyboard.press('Enter')
        expect(note).to_have_text(names[2])
        page.keyboard.press('ArrowRight')
        expect(note).to_have_text(names[0])
        expect(next_).to_be_focused()
        page.keyboard.press('ArrowLeft')
        expect(note).to_have_text(names[2])
        expect(next_).to_be_focused()
        assert sent==len(inputs),(sent,len(inputs))
        expect(page.locator('#settling-help')).to_be_visible(timeout=14000)
        expect(page.locator('#board')).to_be_focused()
        expect(page.locator('#round-results li')).to_have_count(4,timeout=3500)
        expect(score).to_be_hidden()
        expect(next_).to_be_hidden()
        expect(prev).to_be_hidden()
        expect(page.locator('#round-results')).to_be_focused()
        final=lambda p:[row.replace(' (ты)','') for row in p.locator('#round-results li').all_text_contents()]
        for peer in peers:
            expect(peer.locator('#round-results li')).to_have_count(4,timeout=3500)
            assert final(peer)==final(page)
        print(json.dumps(dict(engine=browser.browser_type.name,width=width,
             cameras=3,scoreFollowsFreshCamera=True,keptFocusAndTarget=True,noSpectatorInputs=True,keyArrowsOnButtons=True,focusRetainedThroughSaving=True,finalReceivesFocus=True,identicalFinal=True)),flush=True)

if __name__=='__main__':
    os.environ['WATCH_CYCLE']='1'
    with sync_playwright() as pw:
        for engine,env,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
            with getattr(pw,engine).launch(executable_path=os.environ[env]) as browser,app('spectator-fixture.mjs') as origin:
                check(browser,origin,width)
