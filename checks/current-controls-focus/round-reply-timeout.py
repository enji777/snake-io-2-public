"""A missing HTTP reply must not leave the host's next round stuck."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app,join

HOLD="""()=>{const real=fetch;
 window.holdQA={kind:'receive',committed:0,untransmitted:0,aborted:0};
 window.fetch=async (url, opts)=>{
  const mode=holdQA.kind;
  if(!mode||typeof url!=='string'||!url.endsWith('/start-round'))return real(url,opts);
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
    with actor(browser,origin,width) as (first,events),actor(browser,origin,1280) as (peer,peer_events):
        room=join(first,'MissingReplyHost')
        join(peer,'SameRoomPeer',friend=room)
        first.evaluate(HOLD)
        start=first.locator('#round-start')
        start.click()
        for p in (first,peer):
            expect(p.locator('#round-results')).to_be_visible(timeout=9000)
        assert events==['room','start-round']
        expect(start).to_be_enabled(timeout=8000)
        expect(first.locator('#status')).to_have_text('В сети')
        assert first.evaluate('holdQA.committed===1&&holdQA.aborted===1')
        first.evaluate("holdQA.kind='before'")
        start.focus()
        first.keyboard.press('Enter')
        expect(start).to_be_disabled()
        expect(start).to_be_focused()
        expect(first.locator('#round-start-cue')).to_have_text('Запрашиваю запуск…')
        first.keyboard.press('Enter')
        assert first.evaluate('holdQA.untransmitted')==1
        expect(first.locator('#status')).to_have_text('Нет ответа на запуск. Проверь состояние раунда перед повтором.',timeout=8000)
        expect(start).to_be_enabled()
        expect(start).to_be_focused()
        expect(first.locator('#round-start-cue')).to_have_text('Нет ответа на запуск. Проверь состояние раунда перед повтором.')
        expect(first.locator('#round-results')).to_be_visible()
        assert first.evaluate('holdQA.untransmitted===1&&holdQA.aborted===2')
        assert events==['room','start-round']
        start.click()
        peer.wait_for_function('()=>qaControls.frame?.phase==="active"',timeout=5000)
        assert events==['room','start-round','start-round'] and peer_events==['room']
        expect(first.locator('#status')).to_have_text('В сети')
        expect(first.locator('#room-code')).to_have_text(room)
        return dict(engine=browser.version,width=width,finishedRoundUnlocksAfterLostReply=True,
                    unknownRequestReported=True,onlyManualNextRound=True,sameRoom=True)

if __name__=='__main__':
    rows=[]
    with sync_playwright() as pw:
        for kind,width in [('chromium',320),('webkit',768)]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app('keyboard-final-fixture.mjs') as origin:
                rows.append(check(browser,origin,width))
    print(json.dumps(rows,ensure_ascii=False),flush=True)
