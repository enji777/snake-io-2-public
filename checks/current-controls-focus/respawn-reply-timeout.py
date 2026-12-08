"""QA-16: follow real sandbox snapshots when the respawn response is withheld."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app,join,frame

HOLD="""()=>{const real=fetch;
 window.holdQA={kind:'receive',committed:0,untransmitted:0,aborted:0};
 window.fetch=async (url, opts)=>{
  const mode=holdQA.kind;
  if(!mode||typeof url!=='string'||!url.endsWith('/respawn'))return real(url,opts);
  holdQA.kind='';
  if(mode==='receive'){
    const reply=await real(url,opts);
    if(reply.ok)holdQA.committed++;
  }else holdQA.untransmitted++;
  return new Promise((resolve,reject)=>{
    const stop=()=>{holdQA.aborted++;reject(opts.signal.reason);};
    if(opts?.signal?.aborted)stop();
    else opts?.signal?.addEventListener('abort',stop,{once:true});
  });
 };
}"""

def check(browser,origin,width):
    with actor(browser,origin,width) as (p,events):
        room=join(p,'RespawnReplyQA','sandbox')
        path=f'/room/{room}/respawn'
        attempted=[]
        p.on('request',lambda r:attempted.append(path) if r.method=='POST' and r.url==origin+path else None)
        control=p.locator('#respawn')
        expect(control).to_be_visible(timeout=14000)
        p.evaluate(HOLD)
        control.click()
        p.wait_for_function('()=>qaControls.frame?.self?.alive===true&&holdQA.committed===1',timeout=4500)
        expect(control).to_be_hidden()
        live=frame(p);x,y=live['self']['x'],live['self']['y'];w,h=live['world']['width'],live['world']['height']
        _,direction=min((x,'ArrowLeft'),(w-x,'ArrowRight'),(y,'ArrowUp'),(h-y,'ArrowDown'))
        p.locator('#board').focus();p.keyboard.press(direction);p.keyboard.down('Space')
        # A second ordinary wall collision must not erase the confirmation
        # already received in a live snapshot.
        p.wait_for_function('()=>qaControls.frame?.self?.alive===false&&holdQA.aborted===0',timeout=5700)
        p.keyboard.up('Space')
        expect(control).to_be_visible()
        expect(control).to_be_enabled(timeout=8000)
        expect(p.locator('#status')).to_have_text('В сети',timeout=1000)
        assert attempted==[path] and p.evaluate('holdQA.aborted===1')
        p.evaluate("holdQA.kind='before'")
        control.click()
        expect(control).to_be_disabled()
        expect(p.locator('#status')).to_have_text('Нет ответа на возрождение. Проверь состояние змейки перед повтором.',timeout=8000)
        expect(control).to_be_enabled()
        assert attempted==[path] and p.evaluate('holdQA.untransmitted===1&&holdQA.aborted===2')
        with p.expect_response(lambda r:r.url==origin+path and r.request.method=='POST' and r.status==200,timeout=5000):
            control.click()
        p.wait_for_function('()=>qaControls.frame?.self?.alive===true',timeout=3500)
        expect(p.locator('#status')).to_have_text('В сети')
        expect(p.locator('#room-code')).to_have_text(room)
        assert events==['room'] and attempted==[path,path]
        return dict(engine=browser.version,width=width,confirmedRevivalRemainsConfirmedAfterSecondDeath=True,
                    unknownRequestReported=True,onlyExplicitRespawn=True,sameRoom=True)

if __name__=='__main__':
    rows=[]
    with sync_playwright() as pw:
        for kind,width in [('chromium',320),('webkit',768)]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app() as origin:
                rows.append(check(browser,origin,width))
    print(json.dumps(rows,ensure_ascii=False),flush=True)
