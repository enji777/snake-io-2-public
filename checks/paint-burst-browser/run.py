"""Measure leaderboard sorting during one synthetic short burst, not FPS."""
from pathlib import Path
import os,subprocess,sys
from playwright.sync_api import sync_playwright,expect
mode=os.environ.get('SNAKE_QA_ENGINE','chromium')
observe=Path(__file__).with_name('observe-burst.js').read_text()
with sync_playwright() as pw:
 browser=getattr(pw,mode).launch(executable_path=os.environ['SNAKE_QA_BROWSER'],**(
  {'args':['--no-sandbox','--no-proxy-server','--disable-dev-shm-usage']} if mode=='chromium' else {}))
 for root,expected in [(sys.argv[1],8),(sys.argv[2],2)]:
  with subprocess.Popen(['node','--input-type=module','-e',"""
 import {makeUnifiedServer} from './server.mjs';
 const app=makeUnifiedServer({dbPath:':memory:',roundOptions:{seconds:8,countdown:.3}});
 app.listen(0,'127.0.0.1',()=>console.log(app.address().port));
 process.once('SIGTERM',()=>void app.stop());
  """],cwd=root,stdout=subprocess.PIPE,text=True) as server:
   try:
    origin='http://127.0.0.1:'+str(int(server.stdout.readline()))
    ctx=browser.new_context(viewport={'width':390,'height':844},has_touch=True,service_workers='block')
    ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
    ctx.add_init_script(observe)
    p=ctx.new_page();errors=[]
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.goto(origin+'/',wait_until='domcontentloaded')
    p.locator('#solo').click()
    expect(p.locator('#status')).to_contain_text('В сети',timeout=8000)
    with p.expect_response(lambda r:r.url.endswith('/start-round')) as reply:
     p.locator('#round-start').click()
    assert reply.value.ok
    p.wait_for_function('()=>observeFoodBurst.active')
    p.evaluate('observeFoodBurst.arm()')
    p.wait_for_function('()=>observeFoodBurst.done')
    ev=p.evaluate('observeFoodBurst')
    assert (ev['clears'],ev['marks'],ev['rankSorts'])==(1,[78.25],expected),ev
    assert "321" in ev["score"],ev
    expect(p.locator('#status')).to_contain_text('В сети')
    assert not errors,errors
    print(f'{mode} 390px: 8 local snapshots submitted together; {ev["rankSorts"]} scoreboard sorts; 1 food layer redraw; connection remained active')
    ctx.close()
   finally:
    server.terminate()
    assert server.wait(timeout=10)==0
 browser.close()
