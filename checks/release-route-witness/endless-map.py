"""Watch a real local Endless pickup disappear from the canvas minimap."""
import json
import os
import select
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[2]
OBSERVE="""(()=>{
 const g=CanvasRenderingContext2D.prototype,draw=g.drawImage,box=g.fillRect,arc=g.arc;
 const m=window.mapWitness={marker:null,map:null,right:null,auras:{}};
 g.arc=function(x,y,r,start,end,...args){
  if(this.canvas.id==='board'&&(r===18&&this.strokeStyle==='#ffde82'||r===21&&this.strokeStyle==='#b8f9c5'))
   m.auras[r]=performance.now();
  if(this.canvas.id==='board'&&r===5.5&&this.strokeStyle==='#ffde82')
   m.marker={t:performance.now(),x,y,map:m.map,right:m.right};
  return Reflect.apply(arc,this,[x,y,r,start,end,...args]);
 };
 g.drawImage=function(image,...args){
  if(this.canvas.id==='board'&&image.width===1024&&image.height===704&&(args.length===4||args.length===8)){
   const t=this.getTransform();
   m.right=(this.canvas.width-t.e)/t.a;
  }
  return Reflect.apply(draw,this,[image,...args]);
 };
 g.fillRect=function(x,y,w,h){
  if(this.canvas.id==='board'&&w===96&&h===64)m.map={x,y};
  return Reflect.apply(box,this,[x,y,w,h]);
 };

})()"""

def check(browser,origin,width,mode='sandbox'):
    context=browser.new_context(viewport={'width':width,'height':844},service_workers='block',reduced_motion='reduce')
    try:
        context.add_init_script(OBSERVE)
        context.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
        page=context.new_page()
        errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
        page.goto(origin)
        field=page.locator('#room-mode')
        if not field.is_visible():page.locator('#arcade-room-jump').click()
        field.select_option(mode)
        page.locator('#room-nickname').fill('MapWitness')
        page.locator('#submit').click()
        expect(page.locator('#status')).to_have_text('В сети')
        if mode=='sandbox':
            legend=page.locator('#endless-minimap-help')
            expect(legend).to_be_visible()
            expect(legend).to_contain_text('∪ магнит, ⚡ скорость, ×2 очки за еду')
            try:
                page.wait_for_function('()=>mapWitness.marker!==null',timeout=6500)
            except Exception:
                print(dict(engine=browser.version,width=width,witness=page.evaluate('mapWitness'),errors=errors),flush=True)
                raise
            m=page.evaluate('mapWitness.marker')
            assert m['right']<900,m
            assert abs(m['x']-m['map']['x']-84.375)<.01 and abs(m['y']-m['map']['y']-32)<.01,m
            compass=page.locator('#bonus-compass')
            expect(compass).to_have_accessible_name('Скорость за экраном справа')
            expect(compass.locator('.bonus-compass-arrow')).to_have_text('→')
            assert compass.evaluate('el=>getComputedStyle(el).pointerEvents==="none"')
            if width==320 and browser.browser_type.name=='chromium' and os.environ.get('COMPASS_SHOT'):
                page.screenshot(path=os.environ['COMPASS_SHOT'])
            deck=page.locator('#gameplay-powers')
            speed=deck.locator('[data-power="speed"]')
            double=deck.locator('[data-power="double"]')
            expect(speed).to_contain_text('Скорость',timeout=6500)
            expect(compass).to_be_hidden()
            expect(double).to_contain_text('Еда ×2',timeout=1800)
            assert deck.evaluate('el=>getComputedStyle(el).pointerEvents==="none"')
            assert deck.get_attribute('aria-live')=='off'
            board=page.locator('#board').bounding_box(); badge=deck.bounding_box()
            assert board['y']+board['height']/2<badge['y'] and badge['y']+badge['height']<=board['y']+board['height']+1
            page.wait_for_function('()=>performance.now()-mapWitness.marker.t>300',timeout=1800)
            page.wait_for_function('()=>mapWitness.auras[18]&&mapWitness.auras[21]',timeout=1800)
            expect(speed).to_contain_text('1 с',timeout=5200)
            expect(speed).to_be_hidden(timeout=2800)
            expect(double).to_be_visible()
            page.wait_for_function('()=>performance.now()-mapWitness.auras[18]>300',timeout=1800)
            expect(double).to_be_hidden(timeout=8500)
            expect(deck).to_be_hidden()
            page.wait_for_function('()=>performance.now()-mapWitness.auras[21]>300',timeout=1800)
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
            out=dict(width=width,offscreenMarker=True,removedOnRealPickup=True,authoritativeTimers=True,aurasExpire=True)
        else:
            expect(page.locator('#endless-minimap-help')).to_be_hidden()
            expect(page.locator('#bonus-compass')).to_be_hidden()
            expect(page.locator('#round-start')).to_be_enabled()
            page.locator('#round-start').click()
            expect(page.locator('#overlay')).to_be_hidden(timeout=9000)
            page.wait_for_timeout(650)
            assert not page.evaluate('mapWitness.marker')
            if width>500:assert not page.evaluate('mapWitness.map')
            out=dict(width=width,timedNoMarker=True)
        assert not errors,errors
        return out
    finally:
        context.close()

if __name__=='__main__':
    child=subprocess.Popen(['node',str(ROOT/'checks/release-route-witness/endless-map-fixture.mjs')],
                           cwd=ROOT,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    try:
        assert select.select([child.stdout],[],[],10)[0],child.poll()
        origin='http://127.0.0.1:'+str(int(child.stdout.readline().strip()))
        with sync_playwright() as pw:
            results=[]
            for engine,exe in [('chromium',os.environ['CHROMIUM']),('webkit',os.environ['QA_WEBKIT'])]:
                with getattr(pw,engine).launch(executable_path=exe) as browser:
                    cases=[check(browser,origin,width) for width in (320,1120)]
                    cases.append(check(browser,origin,1120,'timed'))
                    results.append(dict(engine=browser.version,cases=cases))
            print(json.dumps(results),flush=True)
    finally:
        child.terminate();child.wait(8)
        assert child.returncode==0
