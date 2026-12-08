"""Loopback: a queued SSE chunk and stream cancellation resolve in the same turn."""
import json,os,re
from playwright.sync_api import expect,sync_playwright
from run import actor,app,join,frame,safe_heading

INJECT=r"""()=>{
 const real=fetch,encode=new TextEncoder();
 const qa=window.bufferedAbortQA={opens:0,freeze:false,stalledFrames:0,completedReadOnAbort:0};
 window.fetch=async (input,opts)=>{
  const response=await real(input,opts);
  if(typeof input!=='string'||!input.endsWith('/stream')||!response.ok)return response;
  const gen=++qa.opens,signal=opts.signal;
  if(gen!==1)return response;
  const reader=response.body.getReader();
  let tail='',queued=null,done=false;
  const decoder=new TextDecoder();
  const body=new ReadableStream({
   start(out){
    signal.addEventListener('abort',()=>{
     if(!qa.freeze||!queued||done)return;
     // The real reader already received a legitimate heartbeat; let that
     // queued read complete during cancellation instead of rejecting it.
     out.enqueue(queued);out.close();done=true;qa.completedReadOnAbort++;
    },{once:true});
    (async()=>{
     try{
      while(!done){
       const r=await reader.read();if(r.done)break;
       tail+=decoder.decode(r.value,{stream:true});
       for(let at;(at=tail.indexOf('\n\n'))>=0;){
        const msg=tail.slice(0,at);tail=tail.slice(at+2);
        if(qa.freeze&&msg.startsWith('event: snapshot\n')){qa.stalledFrames++;continue;}
        if(qa.freeze&&msg.startsWith('event: heartbeat\n'))queued=encode.encode(msg+'\n\n');
        out.enqueue(encode.encode(msg+'\n\n'));
       }
       if(tail.length>65536)throw Error('fixture_buffer_limit');
      }
      if(!done)out.close();
     }catch(e){if(!done)out.error(e);}
    })();
   },cancel:()=>reader.cancel()
  });
  return new Response(body,{status:response.status,headers:response.headers});
 };
}"""

def check(browser,origin,width):
    with actor(browser,origin,width) as (p,events),actor(browser,origin,1280) as (peer,peer_events):
        p.evaluate(INJECT)
        room=join(p,'AbortQueuedFrame')
        join(peer,'PeerStillAdvances',friend=room)
        original=p.evaluate("sessionStorage.getItem('snake.resume.v1')")
        p.evaluate("""r=>{window.qaControlsExpectedClosedStreams=new Set(['/room/'+r+'/stream']);}""",room)
        p.locator('#round-start').click()
        for f in (p,peer):
            f.wait_for_function('()=>qaControls.frame?.phase==="active"')
            safe_heading(f)
        initial=frame(peer)['tick']
        p.evaluate('bufferedAbortQA.freeze=true')
        peer.wait_for_function('t=>qaControls.frame?.phase==="active"&&qaControls.frame.tick>t+30',arg=initial,timeout=4500)
        p.wait_for_function('()=>bufferedAbortQA.completedReadOnAbort===1',timeout=8500)
        p.wait_for_function('()=>bufferedAbortQA.opens===2',timeout=5200)
        expect(p.locator('#status')).to_have_text('В сети',timeout=5200)
        expect(p.locator('#round-clock')).to_have_text(re.compile(r'^(?:\d+:\d\d|Итоги|Сохранение)$'),timeout=4000)
        assert p.evaluate('bufferedAbortQA.stalledFrames>50')
        assert p.evaluate("sessionStorage.getItem('snake.resume.v1')")==original
        assert frame(peer)['tick']>initial+30
        assert events==['room','start-round'] and peer_events==['room']
        return dict(engine=browser.version,width=width,realQueuedHeartbeatOnCancellation=True,oneRecoveryStream=True,
                    sameSeat=True,peerAdvanced=True,noExtraAdmission=True)

if __name__=='__main__':
    rows=[]
    with sync_playwright() as pw:
        for kind,width in [('chromium',320),('webkit',768)]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app() as origin:
                rows.append(check(browser,origin,width))
    print(json.dumps(rows,ensure_ascii=False),flush=True)
