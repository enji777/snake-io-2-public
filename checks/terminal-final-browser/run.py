"""One real timed round; hold and then terminally reject one reconnect."""
import os
from pathlib import Path
import subprocess
import sys
from playwright.sync_api import sync_playwright,expect

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent/'current-controls-focus'))
from run import actor, join, result_list  # noqa: E402

ENGINE=os.environ.get('SNAKE_QA_ENGINE','chromium')
INJECT=r"""({status,error})=>{
 const original=window.fetch.bind(window);
 const control=window.qaTerminal={drop:false,retries:0,end:null,release:null};
 window.fetch=async (input,init)=>{
   const path=new URL(typeof input==='string'?input:input.url,location.origin).pathname;
   if(!/^\/room\/[A-HJ-NP-Z2-9]{6}\/stream$/.test(path))return original(input,init);
   if(control.drop){
     control.retries++;
     await new Promise(resolve=>{control.release=resolve;});
     return new Response(JSON.stringify({error}),{status,headers:{'Content-Type':'application/json'}});
   }
   const response=await original(input,init);
   const reader=response.body.getReader();
   control.end=()=>{control.drop=true;window.qaControlsExpectedClosedStreams=new Set([path]);void reader.cancel();};
   return new Response(new ReadableStream({
     async pull(out){const {done,value}=await reader.read();if(done)out.close();else out.enqueue(value);},
     cancel(){return reader.cancel();}
   }),{status:response.status,headers:response.headers});
 };
}"""
with subprocess.Popen(['node','--input-type=module','-e','''
 import {makeUnifiedServer} from './server.mjs';
 const app=makeUnifiedServer({dbPath:':memory:',roundOptions:{seconds:4.5,countdown:.6}});
 app.listen(0,'127.0.0.1',()=>console.log(app.address().port));
 process.once('SIGTERM',()=>void app.stop());
'''],cwd=sys.argv[1],stdout=subprocess.PIPE,text=True) as server:
    try:
        origin='http://127.0.0.1:'+str(int(server.stdout.readline()))
        with sync_playwright() as pw:
            extra=dict(args=['--no-sandbox','--no-proxy-server','--disable-dev-shm-usage']) if ENGINE=='chromium' else {}
            browser=getattr(pw,ENGINE).launch(executable_path=os.environ['SNAKE_QA_BROWSER'],**extra)
            with actor(browser,origin,1280) as (host,_), actor(browser,origin,390,True) as (peer,posts):
                error,status=('session_unavailable',401) if ENGINE=='chromium' else ('room_not_found',404)
                peer.evaluate(INJECT,{'status':status,'error':error})
                room=join(host,'QATerminalHost')
                join(peer,'QATerminalPeer',friend=room,touch=True)
                expect(host.locator('#round-start-roster-note')).to_contain_text('2 из 2')
                host.locator('#round-start').click()
                for page in [host,peer]:
                    expect(page.locator('#round-results')).to_be_visible(timeout=12000)
                final=result_list(host)
                assert len(final)==2 and final==result_list(peer)
                notice=peer.locator('#result-replay')
                peer.evaluate('qaTerminal.end()')
                expect(notice).to_have_text('Новый матч станет доступен после восстановления связи.')
                peer.wait_for_function('() => typeof qaTerminal.release === "function"')
                peer.evaluate('qaTerminal.release()')
                expect(peer.locator('#status')).to_contain_text('Игровая сессия истекла' if ENGINE=='chromium' else 'Комната уже закрылась')
                expect(notice).to_have_text('Нажми «Выйти», чтобы вернуться в меню и выбрать новый матч.')
                expect(peer.locator('#round-start')).to_be_hidden()
                expect(peer.locator('#round-results')).to_be_visible()
                assert result_list(peer)==final==result_list(host)
                expect(peer.locator('#result-reward-note')).to_contain_text('гостем')
                assert peer.evaluate('qaTerminal.retries')==1
                assert posts==['room']
                peer.locator('#leave').tap()
                expect(peer.locator('#lobby')).to_be_visible()
                assert posts==['room','leave'],posts
            print(f'{ENGINE}: {status} terminal result retains identical final and guest note; while pending the retry is truthful; Exit returns to lobby without new admission')
            browser.close()
    finally:
        server.terminate()
        assert server.wait(timeout=10)==0
