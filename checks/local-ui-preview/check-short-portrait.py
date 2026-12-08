import os,re
import subprocess
from pathlib import Path

from playwright.sync_api import sync_playwright,expect

root=Path(__file__).resolve().parents[2]
server=subprocess.Popen(['node','--disable-warning=ExperimentalWarning','--input-type=module','-e',
'''import {makeUnifiedServer} from './server.mjs';
 const app=makeUnifiedServer({dbPath:':memory:',roundOptions:{seconds:15,countdown:.32}});
 app.listen(0,'127.0.0.1',()=>console.log(app.address().port));
 process.once('SIGTERM',async()=>{await app.stop();process.exit(0)});'''],cwd=root,stdout=subprocess.PIPE,text=True)
try:
 port=int(server.stdout.readline())
 origin=f'http://127.0.0.1:{port}'
 with sync_playwright() as pw:
  engine=os.environ.get('QA_ENGINE','chromium')
  if engine not in ('chromium','webkit'):raise ValueError('unsupported engine')
  options={'executable_path':os.environ.get('CHROMIUM')} if engine=='chromium' else {}
  browser=getattr(pw,engine).launch(**options)
  print(engine,browser.version,flush=True)
  for width,height in ((320,480),(320,568),(360,640),(390,844)):
   page=browser.new_page(viewport={'width':width,'height':height},is_mobile=True,has_touch=True)
   page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
   page.goto(origin)
   expect(page.locator('#lobby')).to_be_visible()
   page.locator('#solo').click()
   expect(page.locator('#board')).to_be_visible()
   expect(page.locator('#status')).to_contain_text('В сети',timeout=8000)
   start=page.locator('#round-start')
   expect(start).to_be_enabled(timeout=8000)
   with page.expect_response(lambda r:r.url.endswith('/start-round')) as reply:
    start.click()
   assert reply.value.status==200,reply.value.status
   expect(page.locator('#round-clock')).to_have_text(re.compile(r'^\d+:\d\d$'),timeout=8000)
   page.wait_for_timeout(750)
   page.evaluate('window.scrollTo(0,0)')
   sizes=page.evaluate('''() => ({
    layoutWidth:innerWidth, scrollWidth:document.documentElement.scrollWidth,
    height:visualViewport.height, bottom:document.querySelector('#boost').getBoundingClientRect().bottom,
    targetHeight:document.querySelector('#boost').getBoundingClientRect().height,
    boardHeight:document.querySelector('#board').getBoundingClientRect().height
   })''')
   print(width,height,sizes,flush=True)
   if os.environ.get('STRICT')=='1':
    assert sizes['scrollWidth']==sizes['layoutWidth'] and sizes['targetHeight']>=44
    assert sizes['bottom']<=sizes['height']-4,(width,height,sizes)
   page.close()
  browser.close()
finally:
 server.terminate()
 assert server.wait(timeout=10)==0
