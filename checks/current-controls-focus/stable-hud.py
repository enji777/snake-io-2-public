"""Counts redundant DOM changes while real local snapshots advance."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app,join,safe_heading

OBSERVE="""()=>{
 const data=window.hudMutations={sameScore:0,changedScore:0,boostStateWrites:0,skinVisibilityWrites:0,readyAriaWrites:0,queueVisibilityWrites:0};
 for(const id of ['score','boost','player-skin','room-ready-toggle','queued-next-round']){
  new MutationObserver(records=>{
   for(const m of records){
    if(id==='score'){
     const same=[...m.removedNodes].map(n=>n.textContent).join('')===[...m.addedNodes].map(n=>n.textContent).join('');
     data[same?'sameScore':'changedScore']++;
    }else data[{'boost':'boostStateWrites','player-skin':'skinVisibilityWrites',
      'room-ready-toggle':'readyAriaWrites','queued-next-round':'queueVisibilityWrites'}[id]]++;
   }
  }).observe(document.getElementById(id),
    id==='score'?{childList:true}:{attributes:true,attributeFilter:
      id==='room-ready-toggle'?['aria-pressed','aria-disabled']:[id==='boost'?'disabled':'hidden']});
 }
}"""

with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app('pickup-fixture.mjs') as origin:
    with actor(browser,origin,320,True) as (page,events):
        join(page,'HudPickUp',touch=True)
        page.evaluate(OBSERVE)
        start=page.evaluate('qaControls.count')
        page.wait_for_function('n=>qaControls.count>=n+12 && qaControls.frame?.phase==="waiting"',arg=start)
        waiting=page.evaluate('({...hudMutations})')
        page.locator('#round-start').tap()
        page.wait_for_function('()=>qaControls.frame?.phase==="active"')
        safe_heading(page)
        page.wait_for_function("()=>Number(document.getElementById('score').textContent)>0")
        start=page.evaluate('qaControls.count')
        page.wait_for_function('n=>qaControls.count>=n+12 && qaControls.frame?.phase==="active"',arg=start)
        result=page.evaluate('({...hudMutations})')
        expect(page.locator('#boost')).to_be_enabled()
        assert result['changedScore']>=1 and events==['room','start-round'],(result,events)
        if os.getenv('QA_SECOND_BASELINE')=='1':
            assert waiting['readyAriaWrites']>=20 and waiting['queueVisibilityWrites']>=10,waiting
        elif os.getenv('QA_BASELINE')=='1':
            assert waiting['sameScore']>=10 and waiting['boostStateWrites']>=10 and waiting['skinVisibilityWrites']>=10,waiting
        else:
            assert waiting==dict(sameScore=0,changedScore=0,boostStateWrites=0,skinVisibilityWrites=0,readyAriaWrites=0,queueVisibilityWrites=0),waiting
            assert result['sameScore']==result['skinVisibilityWrites']==result['readyAriaWrites']==result['queueVisibilityWrites']==0 and result['boostStateWrites']==1,result
        print(json.dumps(dict(browser=browser.version,width=320,waiting=waiting,postPickup=result,genuineScoreChange=True)))
