"""Loopback: one rendered score update must retain the focused leaderboard and its rows."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app,join,safe_heading

PROBE=r"""()=>{
 const real=fetch,qa=window.boardWitness={bump:false,changed:0};
 window.fetch=async (url,options)=>{
   const response=await real(url,options);
   if(typeof url!=='string'||!url.endsWith('/stream')||!response.ok)return response;
   const decoder=new TextDecoder(),encoder=new TextEncoder();let tail='';
   const body=response.body.pipeThrough(new TransformStream({transform(chunk,out){
     tail+=decoder.decode(chunk,{stream:true});
     for(let i;(i=tail.indexOf('\n\n'))>=0;){
      let event=tail.slice(0,i);tail=tail.slice(i+2);
      if(qa.bump&&event.startsWith('event: snapshot\ndata: ')){
       const data=JSON.parse(event.slice('event: snapshot\ndata: '.length));
       const p=data.players.find(row=>row.nick==='BoardPeer1');
       if(p&&data.round?.phase==='active'){
         p.score+=15;qa.changed++;
         event='event: snapshot\ndata: '+JSON.stringify(data);
       }
      }
      out.enqueue(encoder.encode(event+'\n\n'));
     }
   }}));
   return new Response(body,{status:response.status,headers:response.headers});
 };
}"""

def check(pw,browser,root):
    peers=pw.request.new_context()
    try:
        with actor(browser,root,320,touch=True) as (p,events):
            p.evaluate(PROBE)
            room=join(p,'BoardHost',touch=True)
            for i in range(4):
                r=peers.post(root+'/room',data={'code':room,'nick':'BoardPeer'+str(i)},timeout=5000)
                assert r.status==201
            p.locator('#round-start').tap()
            p.wait_for_function('()=>qaControls.frame?.phase==="active"')
            safe_heading(p)
            scores=p.locator('#scores')
            expect(scores.locator('li')).to_have_count(5)
            scores.focus()
            scores.press('End')
            p.wait_for_function("document.getElementById('scores').scrollTop>0")
            p.evaluate("""()=>{const l=document.getElementById('scores');window.boardOriginal={nodes:[...l.children],scroll:l.scrollTop};boardWitness.bump=true;}""")
            expect(scores).to_contain_text('BoardPeer1: 15')
            chase=scores.locator('.score-chase')
            if os.getenv('QA_BASELINE')!='1':
                own=int(p.locator('#score').inner_text())
                assert 0<=own<15
                expect(chase).to_have_text(f'До обгона: {16-own} ед.')
                assert chase.evaluate('e=>e.parentElement.classList.contains("score-own")')
            result=scores.evaluate("""e=>({changed:boardWitness.changed,
                keepsRows:boardOriginal.nodes.every((n,i)=>e.children[i]===n),
                scrollBefore:boardOriginal.scroll,scrollAfter:e.scrollTop})""")
            expect(scores).to_be_focused()
            assert result['changed']>0 and events==['room','start-round']
            if os.getenv('QA_BASELINE')=='1':assert not result['keepsRows']
            else:assert result['keepsRows'] and abs(result['scrollBefore']-result['scrollAfter'])<=1
            return result
    finally:peers.dispose()

if __name__=='__main__':
    with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app() as root:
        print(json.dumps(check(pw,browser,root)),flush=True)
