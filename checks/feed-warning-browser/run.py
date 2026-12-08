"""One real timed room; briefly hold one browser's incoming stream bytes."""
import os
from pathlib import Path
import re
import subprocess
import sys
from playwright.sync_api import sync_playwright,expect

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent/'current-controls-focus'))
from run import actor, join  # noqa: E402

ENGINE=os.environ.get('SNAKE_QA_ENGINE','chromium')
INJECT=r"""()=>{
 const original=window.fetch.bind(window);
 const control=window.qaHold={paused:false,wait:null,streams:0};
 control.release=()=>{control.paused=false;control.wait?.();};
 window.fetch=async (input,init)=>{
   const response=await original(input,init);
   const path=new URL(typeof input==='string'?input:input.url,location.origin).pathname;
   if(!/^\/room\/[A-HJ-NP-Z2-9]{6}\/stream$/.test(path)||!response.ok)return response;
   control.streams++;
   const reader=response.body.getReader();
   const body=new ReadableStream({
     async pull(out){
       const packet=await reader.read();
       if(control.paused)await new Promise(resolve=>{control.wait=resolve;});
       if(packet.done)out.close();else out.enqueue(packet.value);
     },
     cancel(){control.release();return reader.cancel();}
   });
   return new Response(body,{status:response.status,headers:response.headers});
 };
}"""
with subprocess.Popen(['node','--input-type=module','-e','''
 import {makeUnifiedServer} from './server.mjs';
 const app=makeUnifiedServer({dbPath:':memory:',roundOptions:{seconds:9,countdown:.6}});
 app.listen(0,'127.0.0.1',()=>console.log(app.address().port));
 process.once('SIGTERM',()=>void app.stop());
'''],cwd=sys.argv[1],stdout=subprocess.PIPE,text=True) as server:
    try:
        origin='http://127.0.0.1:'+str(int(server.stdout.readline()))
        with sync_playwright() as pw:
            extra=dict(args=['--no-sandbox','--no-proxy-server','--disable-dev-shm-usage']) if ENGINE=='chromium' else {}
            browser=getattr(pw,ENGINE).launch(executable_path=os.environ['SNAKE_QA_BROWSER'],**extra)
            with actor(browser,origin,1280) as (host,_), actor(browser,origin,390,True) as (peer,__):
                peer.evaluate(INJECT)
                room=join(host,'QATimerHost')
                join(peer,'QATimerPeer',friend=room,touch=True)
                expect(host.locator('#round-start-roster-note')).to_contain_text('2 из 2')
                host.locator('#round-start').click()
                peer.bring_to_front()
                note,clock,status=(peer.locator('#'+k) for k in ('round-goal','round-clock','status'))
                boost=peer.locator('#boost')
                overlay=peer.locator('#overlay')
                expect(boost).to_be_enabled()
                expect(overlay).to_be_hidden()
                expect(note).to_have_text('Последние 10 секунд')
                old=host.locator('#round-clock').inner_text()
                before=peer.evaluate("sessionStorage.getItem('snake.resume.v1')")
                peer.evaluate('qaHold.paused=true')
                try:
                    expect(status).to_have_text('Проверяю связь…',timeout=2000)
                    expect(overlay).to_be_hidden()
                    expect(note).to_be_visible()
                    expect(note).to_contain_text('Раунд не на паузе',timeout=1200)
                    expect(clock).to_have_text('—')
                    expect(boost).to_be_disabled()
                    assert not peer.locator('#round-bar').evaluate("e=>e.classList.contains('closing')")
                    expect(host.locator('#round-clock')).not_to_have_text(old,timeout=2400)
                finally:
                    peer.evaluate('qaHold.release()')
                expect(clock).to_have_text(re.compile(r'^\d+:\d\d$'))
                expect(status).to_have_text('В сети')
                expect(note).to_have_text('Последние 10 секунд')
                expect(boost).to_be_enabled()
                assert peer.evaluate('qaHold.streams')==1
                assert peer.evaluate("sessionStorage.getItem('snake.resume.v1')")==before
            print(f'{ENGINE}: user-facing warning visible with arena still uncovered; peer clock advanced; fresh stream byte restored timer and Boost on the same connection')
            browser.close()
    finally:
        server.terminate()
        assert server.wait(timeout=10)==0
