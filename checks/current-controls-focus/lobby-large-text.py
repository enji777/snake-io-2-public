"""Loopback Chromium CSSOM root text scaling only, not browser/OS zoom."""
import json,os,sys
from hashlib import sha256
from pathlib import Path
from playwright.sync_api import expect,sync_playwright

root=(Path(sys.argv[1]).resolve() if len(sys.argv)>1 else Path(__file__).resolve().parents[2]); baseline=len(sys.argv)>2 and sys.argv[2]=='baseline'
sys.path.insert(0,str(root/'checks/current-controls-focus'))
from run import app

SCALE="""()=>{
 if(document.documentElement){document.documentElement.style.setProperty('font-size','200%','important');return;}
 const observer=new MutationObserver(()=>{
  if(!document.documentElement)return;
  document.documentElement.style.setProperty('font-size','200%','important');observer.disconnect();
 });
 observer.observe(document,{childList:true});
}"""
IDLE="""async ()=>{
 await document.fonts.ready;
 await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
}"""
MEASURE=r"""()=>{
 const box=(el)=>el.getBoundingClientRect();
 const outside=(source,bounds)=>{
  const area=box(bounds),range=document.createRange(),text=document.createTreeWalker(source,NodeFilter.SHOW_TEXT);
  let tolerance=0;
  while(text.nextNode()){
   if(!text.currentNode.textContent.trim())continue;
   range.selectNodeContents(text.currentNode);
   for(const r of range.getClientRects()){
    if(r.width) tolerance=Math.max(tolerance,area.left-r.left,r.right-area.right);
   }
  }
  return +Math.max(0,tolerance).toFixed(2);
 };
 const $=s=>document.querySelector(s),solo=$('#solo'),quick=$('#quick'),a=box(solo),b=box(quick);
 return {width:innerWidth,layoutWidth:document.documentElement.clientWidth,rootFont:parseFloat(getComputedStyle(document.documentElement).fontSize),
  docScroll:document.documentElement.scrollWidth,bodyScroll:document.body.scrollWidth,
  headerTextOutside:outside($('header'),$('header')),heroTitleOutside:outside($('#title'),$('.lobby-hero')),
  soloTextOutside:outside(solo,solo),quickTextOutside:outside(quick,quick),soloMinTarget:a.height>=44,
  quickMinTarget:b.height>=44,sameRow:Math.abs(a.top-b.top)<1,separateCol:Math.abs(a.left-b.left)>10,
  gridColumns:getComputedStyle($('#join-shortcuts')).gridTemplateColumns.split(/\s+/).length};
}"""
PROFILE_MEASURE="""el=>{
 const d=el.ownerDocument,w=d.defaultView;
 return {rootFont:parseFloat(w.getComputedStyle(d.documentElement).fontSize),
    width:w.innerWidth,docScroll:d.documentElement.scrollWidth,bodyScroll:d.body.scrollWidth};
}"""

def exercise(browser,origin,width,large):
    context=browser.new_context(viewport={'width':width,'height':844},has_touch=True,is_mobile=True,
                                locale='ru-RU',service_workers='block')
    context.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
    try:
        page=context.new_page();page.set_default_timeout(6500)
        if large:page.add_init_script('('+SCALE+')()')
        page.goto(origin+'/',wait_until='domcontentloaded')
        expect(page.locator('#lobby')).to_be_visible()
        page.evaluate(IDLE)
        measure=page.evaluate(MEASURE)
        assert measure['rootFont']==(32 if large else 16) and measure['layoutWidth']==width,measure
        assert measure['soloMinTarget'] and measure['quickMinTarget'],measure
        if baseline:
            if width==320 and large:
                assert measure['docScroll']>320 and measure['heroTitleOutside']>1 and measure['soloTextOutside']>1,measure
            return {'lobby':measure}
        for e in ('docScroll','bodyScroll'):
            assert measure[e]<=width,measure
        for e in ('headerTextOutside','heroTitleOutside','soloTextOutside','quickTextOutside'):
            assert measure[e]<=1,measure
        if large:
            assert measure['gridColumns']==1 and not measure['sameRow'],measure
        else:
            assert measure['gridColumns']==2 and measure['sameRow'] and measure['separateCol'],measure
        if not large:return {'lobby':measure}
        profile_button=page.locator('#shell-account-button')
        profile_button.tap()
        dialog=page.locator('#shell-profile')
        expect(dialog).to_be_visible()
        frame=page.frame_locator('#shell-profile-frame')
        expect(frame.locator('#auth-password')).to_be_visible()
        profile=frame.locator('main').evaluate(PROFILE_MEASURE)
        assert profile['rootFont']==32 and profile['docScroll']<=profile['width'] and profile['bodyScroll']<=profile['width'],profile
        page.locator('[data-shell-close="shell-profile"]').tap()
        expect(dialog).to_be_hidden()
        expect(profile_button).to_be_focused()
        assert page.evaluate(MEASURE)['docScroll']<=width
        return {'lobby':measure,'profile':profile,'closedAndFocusRestored':True}
    finally:context.close()

with app() as origin,sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM'],
              args=['--no-proxy-server','--disable-dev-shm-usage']) as browser:
    out={'chromium':browser.version,'proof':[exercise(browser,origin,320,True),exercise(browser,origin,390,True),
        exercise(browser,origin,320,False)],'cssomOnlyNotActualZoom':True}
    print(json.dumps(out,ensure_ascii=False))
