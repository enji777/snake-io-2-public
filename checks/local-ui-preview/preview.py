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
 output=Path(os.environ['PREVIEW_DIR'])
 with sync_playwright() as pw:
  browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'))
  for width in (320,390,1280):
   page=browser.new_page(viewport={'width':width,'height':844 if width<500 else 900},is_mobile=width<500,has_touch=width<500)
   page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
   page.goto(origin)
   expect(page.locator('#lobby')).to_be_visible()
   page.screenshot(path=output/f'menu-{width}.png',animations='disabled',full_page=True)
   if width==320:continue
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
   page.screenshot(path=output/f'arena-{width}.png',animations='disabled')
   page.close()
  browser.close()
finally:
 server.terminate()
 assert server.wait(timeout=10)==0
