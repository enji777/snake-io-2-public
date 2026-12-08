"""Canvas proof of own scoreboard points and a reduced-motion comparison."""
import json
import os
from pathlib import Path
import re
import select
import subprocess
from urllib.parse import urlparse
from playwright.sync_api import expect, sync_playwright

HERE=Path(__file__).resolve().parent
PROBE=r"""(() => {
 const qa=window.PickupQA={lines:[]};
 const proto=CanvasRenderingContext2D.prototype,draw=proto.fillText;
 proto.fillText=function(text,x,y,...rest){
  if(this.canvas.id==='board'&&/^\+\d+$/.test(text)&&qa.lines.length<120){
   const point=new DOMPoint(x,y).matrixTransform(this.getTransform());
   qa.lines.push({label:text,visible:point.x>=0&&point.x<=this.canvas.width&&
     point.y>=0&&point.y<=this.canvas.height,score:document.getElementById('score').textContent});
  }
  return draw.call(this,text,x,y,...rest);
 };
})();"""

with subprocess.Popen(['node',str(HERE/'pickup-fixture.mjs')],stdout=subprocess.PIPE,
                      stderr=subprocess.PIPE,text=True) as server:
    try:
        assert select.select([server.stdout],[],[],9)[0]
        origin=json.loads(server.stdout.readline())['origin']
        assert re.fullmatch(r'http://127\.0\.0\.1:[1-9][0-9]{0,4}',origin)
        browser_name=os.environ.get('SNAKE_PICKUP_BROWSER','chromium')
        assert browser_name in ('chromium','webkit')
        with sync_playwright() as pw:
            launch=(lambda:pw.webkit.launch(headless=True,timeout=14000)) if browser_name=='webkit' else (
                lambda:pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),
                    headless=True,args=['--no-proxy-server','--disable-dev-shm-usage']))
            with launch() as browser:
                results=[]
                for width,quiet in [(390,False),(1280,True)]:
                    c=browser.new_context(viewport={'width':width,'height':844},
                        has_touch=width<400,is_mobile=width<400,
                        reduced_motion='reduce' if quiet else 'no-preference',service_workers='block')
                    c.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
                    p=c.new_page();errors=[]
                    p.on('pageerror',lambda e:errors.append(str(e)))
                    p.add_init_script(PROBE)
                    p.goto(origin+'/',wait_until='domcontentloaded')
                    press=lambda selector: (p.locator(selector).tap() if width<400 else p.locator(selector).click())
                    press('#submit')
                    expect(p.locator('#status')).to_have_text('В сети')
                    press('#round-start')
                    expect(p.locator('#score')).to_have_text(re.compile(r'^[1-9][0-9]*$'),timeout=5500)
                    assert p.evaluate("document.documentElement.hasAttribute('data-snake-quiet')")==quiet
                    if not quiet:
                        p.wait_for_function("() => PickupQA.lines.some(l=>l.label==='+1'&&l.visible&&+l.score>0)")
                    expect(p.locator('#round-results li')).to_have_count(1,timeout=12500)
                    lines=p.evaluate('PickupQA.lines')
                    assert bool(lines)!=quiet
                    assert p.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
                    assert not errors,errors
                    results.append({'view':width,'quiet':quiet,'pointsVisible':bool(lines),
                                    'scoreReachedFinal':True})
                    c.close()
                print(json.dumps({'engine':browser_name,'version':browser.version,'cases':results}))
    finally:
        server.terminate()
        try:
            server.wait(timeout=8)
        except subprocess.TimeoutExpired:
            server.kill()
