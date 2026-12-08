"""Loopback: one incomplete welcome must not break subsequent movement."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import accepted,actor,app,join

PROBE=r"""()=>{
 const real=fetch,qa=window.welcomeQA={opens:0,changed:0,turns:[]};
 window.fetch=async (url,opts)=>{
   const response=await real(url,opts);
   if(typeof url!=='string')return response;
   if(url.endsWith('/input'))qa.turns.push(JSON.parse(opts.body).seq);
   if(!url.endsWith('/stream')||!response.ok)return response;
   if(++qa.opens!==1)return response;
   window.qaControlsExpectedClosedStreams=new Set([url]);
   const decoder=new TextDecoder(),encoder=new TextEncoder();
   let tail='';
   const body=response.body.pipeThrough(new TransformStream({
    transform(chunk,out){
     tail+=decoder.decode(chunk,{stream:true});
     for(let i;(i=tail.indexOf('\n\n'))>=0;){
      let event=tail.slice(0,i);tail=tail.slice(i+2);
      if(event.startsWith('event: welcome\ndata: ')){
       const welcome=JSON.parse(event.slice('event: welcome\ndata: '.length));
       event='event: welcome\ndata: '+JSON.stringify({id:welcome.id});
       qa.changed++;
      }
      out.enqueue(encoder.encode(event+'\n\n'));
     }
    }
   }));
   return new Response(body,{status:response.status,headers:response.headers});
 };
}"""

def check(browser,origin,baseline):
    with actor(browser,origin,390) as (p,events):
        p.evaluate(PROBE)
        room=join(p,'WelcomeFixture','sandbox')
        locate=lambda:p.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1'))")
        seat=locate()
        assert seat['room']==room
        p.locator('#board').focus()
        if baseline:
            p.keyboard.press('ArrowDown')
            p.wait_for_function('welcomeQA.turns.includes(null)')
            assert p.evaluate('welcomeQA.opens===1&&welcomeQA.changed===1')
            return {'welcomeAcceptedWithoutSequence':True,'inputSequenceInvalid':True}
        accepted(p,lambda:p.keyboard.press('ArrowDown'),False)
        assert p.evaluate('welcomeQA.changed===1&&welcomeQA.opens===2')
        assert p.evaluate('welcomeQA.turns.every(Number.isSafeInteger)')
        assert locate()==seat and events==['room']
        return {'validWelcomeRequired':True,'oneStreamReconnect':True,'sameSeat':True,'serverAcknowledgedTurn':True}

if __name__=='__main__':
    with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app() as origin:
        print(json.dumps(check(browser,origin,os.getenv('QA_BASELINE')=='1')),flush=True)
