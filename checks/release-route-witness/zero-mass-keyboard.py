"""Prove a real zero-mass keyboard turn reaches the owned loopback server."""
import json
import math
import os
import select
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
ROOT=Path(os.environ.get('QA_ROOT',Path(__file__).resolve().parents[2]))
NODE="""import {makePublicBeta} from './deploy/public-beta.mjs';
 const app=makePublicBeta({secure:false,gameplayV2:true});
 app.listen(0,'127.0.0.1',()=>console.log(app.address().port));
 process.once('SIGTERM',()=>void app.stop());"""
OBSERVE=r"""(()=>{
 const baseFetch=window.fetch;
 window.browserProof={};
 window.fetch=async function(path,...args){
  const res=await baseFetch.call(this,path,...args);
  if(typeof path!=='string'||!path.endsWith('/stream')||!res.ok||!res.body)return res;
  const stream=res.body,baseReader=stream.getReader;
  stream.getReader=function(...args){
   const reader=baseReader.apply(this,args),baseRead=reader.read,decode=new TextDecoder();
   let remain='',own;
   reader.read=async function(...args){
    const part=await baseRead.apply(this,args);
    if(part.done)return part;
    remain+=decode.decode(part.value,{stream:true});
    const chunks=remain.split('\n\n');remain=chunks.pop();
    for(const chunk of chunks){
     const rows=chunk.split('\n'),event=rows.find(x=>x.startsWith('event: '))?.slice(7);
     const data=rows.find(x=>x.startsWith('data: '))?.slice(6);
     if(!data)continue;
     if(event==='welcome')own=JSON.parse(data).id;
     if(event==='snapshot'){
      const player=JSON.parse(data).players.find(p=>p.id===own);
      if(player)browserProof.player={score:player.score,alive:player.alive,turn:player.turn,ack:player.ack};
     }
    }
    return part;
   };
   return reader;
  };
  return res;
 };
 window.addEventListener('keydown',e=>{
  if(e.isTrusted&&e.code==='ArrowUp')browserProof.keypress={...browserProof.player,disabled:document.getElementById('boost').disabled};
 },true);
})()"""

def check(browser,origin,width):
    context=browser.new_context(viewport={'width':width,'height':844})
    try:
        context.add_init_script(OBSERVE)
        context.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
        page=context.new_page()
        errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
        page.goto(origin)
        mode=page.locator('#room-mode')
        if not mode.is_visible():page.locator('#arcade-room-jump').click()
        mode.select_option('sandbox')
        page.locator('#submit').click()
        boost=page.locator('#boost')
        expect(boost).to_have_text('Нужна масса')
        expect(boost).to_be_disabled()
        board=page.locator('#board')
        board.focus()
        page.evaluate('''() => {
            window.addEventListener('keydown',e=>{
              if(e.isTrusted&&e.code==='Space')browserProof.spaces.push({
                cancelled:e.defaultPrevented,
                target:e.target.id,
                disabled:document.getElementById('boost').disabled,
                score:browserProof.player?.score
              });
            });
            browserProof.spaces=[];
        }''')
        page.locator('#scores').focus()
        page.keyboard.press('Space')
        board.focus()
        sent_boost=[]
        page.on('request',lambda r:sent_boost.append(r.post_data_json) if
            r.method=='POST' and r.url.endswith('/input') and r.post_data_json.get('boost') is True else None)
        page.keyboard.press('Space')
        scope,active=page.evaluate('browserProof.spaces')
        assert scope['target']=='scores' and not scope['cancelled'],scope
        assert active['target']=='board' and active['score']==0 and active['disabled'],active
        assert active['cancelled'],'Space on the active zero-mass board fell through to browser scrolling'
        assert sent_boost==[]
        def turn(resp):
            if not resp.url.endswith('/input') or resp.request.method!='POST':return False
            data=resp.request.post_data_json
            return abs(data.get('angle',0)+math.pi/2)<.01 and data.get('boost') is False
        with page.expect_response(turn,timeout=1800) as response:
            page.keyboard.press('ArrowUp')
        assert response.value.status==200,response.value.status
        seq=response.value.request.post_data_json['seq']
        proof=page.evaluate('browserProof.keypress')
        assert proof['alive'] and proof['score']==0 and proof['disabled'],proof
        page.wait_for_function('q=>browserProof.player?.ack>=q&&Math.abs(browserProof.player.turn+Math.PI/2)<.01',arg=seq)
        assert not errors,errors
        return dict(engine=browser.version,width=width,realZeroMass=True,acceptedNonBoostTurn=True,boardSpaceConsumed=True,hudSpaceUnchanged=True,noBoostPOST=True)
    finally:
        context.close()

if __name__=='__main__':
    child=subprocess.Popen(['node','--disable-warning=ExperimentalWarning','--input-type=module','-e',NODE],
                           cwd=ROOT,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    try:
        assert select.select([child.stdout],[],[],10)[0]
        origin='http://127.0.0.1:'+str(int(child.stdout.readline().strip()))
        with sync_playwright() as pw:
            results=[]
            for engine,exe,width in [('chromium',os.environ['CHROMIUM'],960),('webkit',os.environ['QA_WEBKIT'],390)]:
                with getattr(pw,engine).launch(executable_path=exe) as browser:
                    results.append(check(browser,origin,width))
            print(json.dumps(results),flush=True)
    finally:
        child.terminate();child.wait(8)
        assert child.returncode==0
