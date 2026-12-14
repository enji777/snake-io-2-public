"""Loopback: the player's label gets a static dark backing even in quiet mode."""
import os
from playwright.sync_api import expect, sync_playwright
from run import actor, app, join

observe="""() => {
 const ctx=CanvasRenderingContext2D.prototype,draw=ctx.fillText,width=ctx.measureText;
 window.labelWitness={texts:{},measure:0};
 ctx.fillText=function(text,...rest){
  if(this.canvas.id==='board'&&(text==='LabelOwner'||text==='LabelPeer')){
   labelWitness.texts[text]??={};
   labelWitness.texts[text][this.fillStyle]=(labelWitness.texts[text][this.fillStyle]??0)+1;
  }
  return Reflect.apply(draw,this,[text,...rest]);
 };
 ctx.measureText=function(text,...rest){
  if(this.canvas.id==='board'&&text==='LabelOwner')labelWitness.measure++;
  return Reflect.apply(width,this,[text,...rest]);
 };
}"""
with sync_playwright() as pw:
 for kind,key,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
  with getattr(pw,kind).launch(executable_path=os.environ[key]) as browser,app() as origin:
   with actor(browser,origin,width,True) as (first,_),actor(browser,origin,1280) as (second,_):
    first.context.add_init_script('('+observe+')()')
    first.reload()
    first.emulate_media(reduced_motion='reduce')
    expect(first.locator('html')).to_have_attribute('data-snake-quiet','')
    code=join(first,'LabelOwner')
    join(second,'LabelPeer',friend=code)
    second.locator('#room-ready-toggle').click()
    expect(second.locator('#room-ready-toggle')).to_have_attribute('aria-pressed','true')
    first.locator('#round-start').click()
    first.wait_for_function("()=>qaControls.frame?.phase==='active'&&labelWitness.texts.LabelOwner?.['#fff9eb']>=3",timeout=6000)
    state=first.evaluate('labelWitness')
    assert state['measure']==1,state
    assert '#fff9eb' not in state['texts'].get('LabelPeer',{}),state
    assert first.evaluate('document.documentElement.scrollWidth===innerWidth')
    print(kind,width,'own label visible in quiet mode; measured once, no added remote label paint',flush=True)
