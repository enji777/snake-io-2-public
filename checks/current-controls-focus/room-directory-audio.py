"""Actual Web Audio on a trusted click into a listed room, not just form joins."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app

PROBE="""() => {
 const probe=window.qaRoomAudio={contexts:0,sourceStarts:0};
 for(const name of ['AudioContext','webkitAudioContext']){
  const Native=window[name];
  if(typeof Native!=='function')continue;
  Object.defineProperty(window,name,{configurable:true,value:new Proxy(Native,{construct(target,args){
   const ctx=Reflect.construct(target,args);
   probe.contexts++;
   const make=ctx.createBufferSource.bind(ctx);
   ctx.createBufferSource=()=>{
    const source=make(),start=source.start.bind(source);
    source.start=(...args)=>{probe.sourceStarts++;return start(...args);};
    return source;
   };
   return ctx;
  }})});
 }
}"""

def check(browser,root,touch):
    with actor(browser,root,1280) as (host,_),actor(browser,root,320 if touch else 1280,touch) as (guest,events):
        guest.add_init_script(script="("+PROBE+")()")
        guest.reload(wait_until='domcontentloaded')
        expect(guest.locator('#lobby')).to_be_visible()
        guest.evaluate("async()=>{await Promise.all([import('/audio.js'),import('/audio-events.js')]);}")
        assert guest.evaluate('qaRoomAudio.contexts')==0
        host.locator('[name=nick]').fill('AudioHost')
        host.locator('#room-access').select_option('open')
        host.locator('#submit').click()
        expect(host.locator('#status')).to_have_text('В сети')
        room=host.locator('#room-code').inner_text()
        summary=guest.locator('#room-directory summary')
        summary.tap() if touch else summary.press('Enter')
        card=guest.locator(f'[data-room-code="{room}"]')
        expect(card).to_contain_text('AudioHost')
        assert guest.evaluate('qaRoomAudio.contexts')==0
        card.tap() if touch else card.press('Enter')
        expect(guest.locator('#lobby')).to_be_hidden()
        expect(guest.locator('#status')).to_have_text('В сети')
        assert guest.evaluate('qaRoomAudio.contexts')==1,'listed room did not unlock Web Audio'
        assert guest.evaluate('qaRoomAudio.sourceStarts')==0,'waiting room was not silent'
        expect(host.locator('#waiting-roster-list li')).to_have_count(2)
        expect(host.locator('#waiting-roster-list .waiting-roster-link')).to_have_count(0)
        with host.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/start-round')) as reply:
            host.locator('#round-start').click()
        assert reply.value.status==200,reply.value.status
        guest.wait_for_function('()=>qaRoomAudio.sourceStarts>0',timeout=6500)
        expect(guest.locator('#boost')).to_be_enabled(timeout=6500)
        assert events==['room']
        return dict(engine=browser.version,touch=touch,trustedListedJoinUnlocksAudio=True,waitingRoomSilent=True,
                    nextRoundStartedSources=True,noExtraAdmission=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind in os.getenv('QA_ENGINES','chromium,webkit').split(','):
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app() as root:
                rows.append(check(browser,root,kind=='chromium'))
        print(json.dumps(rows,ensure_ascii=False),flush=True)
