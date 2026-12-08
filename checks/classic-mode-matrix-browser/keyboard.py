"""Loopback product UI, trusted desktop and mobile inputs, first painted minimap marker."""
import json
import os
import select
import subprocess
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

ROOT=Path(__file__).resolve().parents[2]
NODE="""import {makeUnifiedServer} from './server.mjs';
 const app=makeUnifiedServer({dbPath:':memory:'});
 app.listen(0,'127.0.0.1',()=>console.log(app.address().port));
 process.on('SIGTERM',async()=>{await app.stop();process.exit(0)});"""
OBSERVE="""if(location.pathname==='/offline'){
 let seed=0x65c013e3;Math.random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;};
 const base=CanvasRenderingContext2D.prototype, arc=base.arc;
 window.classicMotion={own:null,events:[]};
 let first=false;
 base.arc=function(x,y,r,...args){
  if(this.canvas.id==='mm'){
   if(r>10)first=true;
   else if(first){first=false;if(r===6)classicMotion.own=[x,y];}
  }
  return Reflect.apply(arc,this,[x,y,r,...args]);
 };
 for(const name of ['keydown','keyup','pointerdown','pointercancel'])addEventListener(name,e=>{
  if(e.isTrusted)classicMotion.events.push([name,e.code||e.pointerType,e.target.id]);},true);
}"""

def check(browser,origin,width,mobile=False):
    ctx=browser.new_context(viewport={'width':width,'height':844},has_touch=mobile,is_mobile=mobile)
    ctx.add_init_script(OBSERVE)
    ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
    p=ctx.new_page()
    errs=[];p.on('pageerror',lambda e:errs.append(type(e).__name__))
    p.goto(origin+'/')
    opener=p.locator('#shell-classic-button')
    def act(loc):
        loc.tap() if mobile else loc.click()
    act(opener)
    f=p.frame_locator('#shell-classic-frame')
    field=f.locator('#c')
    boost=f.locator('#bt')
    go=f.locator('#go')
    classic=lambda expression:field.evaluate('(el)=>'+expression)
    if not mobile:
        act(f.locator('#shop>summary'))
        name=f.locator('#nm');name.fill('Кто');name.press('Space');name.press('ArrowLeft')
        expect(go).to_have_text('Играть')
        act(f.locator('#shop>summary'))
    act(go)
    expect(field).to_be_focused()
    inner=next(x for x in p.frames if '/offline?' in x.url)
    inner.wait_for_function('()=>classicMotion.own')
    pt=lambda:classic('classicMotion.own')
    def steer(axis,key_pos,key_neg):
        sign=-1 if pt()[axis]>100 else 1
        key=key_pos if sign==1 else key_neg
        p.keyboard.down(key)
        try:
            p.wait_for_timeout(360)
            a=pt()
            inner.wait_for_function('({axis,sign,a})=>sign*(classicMotion.own[axis]-a[axis])>1.8',
                                    arg={'axis':axis,'sign':sign,'a':a},timeout=1800)
            b=pt()
            assert abs(b[1-axis]-a[1-axis])<=max(1.3,abs(b[axis]-a[axis])*.55),(a,b)
        finally:p.keyboard.up(key)
        return key
    keys=[];mixed=False
    if not mobile:
        keys=[steer(0,'ArrowRight','ArrowLeft'),steer(1,'s','w')]
        p.keyboard.down('Space')
        expect(boost).to_have_attribute('aria-pressed','true')
        p.keyboard.up('Space')
        expect(boost).to_have_attribute('aria-pressed','false')
    else:
        p.keyboard.down('Space')
        expect(boost).to_have_attribute('aria-pressed','true')
        cdp=ctx.new_cdp_session(p)
        box=boost.bounding_box()
        points=[{'id':9,'x':box['x']+box['width']/2,'y':box['y']+box['height']/2}]
        cdp.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':points})
        p.keyboard.up('Space')
        expect(boost).to_have_attribute('aria-pressed','true')
        cdp.send('Input.dispatchTouchEvent',{'type':'touchCancel','touchPoints':[]})
        expect(boost).to_have_attribute('aria-pressed','false')
        assert ['pointercancel','touch','bt'] in classic('classicMotion.events')
        mixed=True
    p.keyboard.down('Space')
    expect(boost).to_have_attribute('aria-pressed','true')
    p.keyboard.press('p')
    expect(boost).to_have_attribute('aria-pressed','false')
    expect(go).to_be_focused()
    expect(go).to_have_text('Продолжить')
    p.keyboard.up('Space')
    p.keyboard.press('p')
    expect(field).to_be_focused()
    expect(boost).to_have_attribute('aria-pressed','false')
    assert classic("classicMotion.events.some(e=>e[0]==='keydown'&&e[1]==='Space'&&e[2]==='c')")
    act(p.get_by_role('button',name='Выйти из классики в меню'))
    expect(opener).to_be_focused()
    assert not errs,errs
    ctx.close()
    return {'version':browser.version,'width':width,'arrowsAndWASD':keys,
            'mixedTouchAndSpace':mixed,'pauseReleasesBoost':True,'focusRoundTrip':True,'pageErrors':0}

child=subprocess.Popen(['node','--disable-warning=ExperimentalWarning','--input-type=module','-e',NODE],
                      cwd=ROOT,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
try:
    assert select.select([child.stdout],[],[],10)[0]
    origin='http://127.0.0.1:'+str(int(child.stdout.readline().strip()))
    with sync_playwright() as pw:
        with pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as chrome:
            results=[check(chrome,origin,1280),check(chrome,origin,390,True)]
        with pw.webkit.launch() as webkit:
            results.append(check(webkit,origin,1280))
        print(json.dumps(results),flush=True)
finally:
    child.terminate();child.wait(8)
    assert child.returncode==0
