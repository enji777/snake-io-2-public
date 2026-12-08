"""Loopback Chrome 320×844 text reflow in a genuine two-player timed match."""
import json,os,sys,re
from hashlib import sha256
from pathlib import Path
from playwright.sync_api import expect,sync_playwright

root=(Path(sys.argv[1]).resolve() if len(sys.argv)>1 else Path(__file__).resolve().parents[2]); baseline=len(sys.argv)>2 and sys.argv[2]=='baseline'
os.environ['SNAKE_QA_APP']=str(root)
sys.path.insert(0,str(root/'checks/current-controls-focus'))
from run import app,actor,join,center,result_list

T=Path(__file__).with_name('visible-feed-audio-fixture.mjs').resolve()
PROBE=r"""()=>{
 const $=s=>document.querySelector(s),t=$('#game .telemetry'),h=document.documentElement;
 const b=t.getBoundingClientRect(),boost=$('#boost').getBoundingClientRect(),score=$('#scores').getBoundingClientRect();
 const measure=s=>{
  const n=$(s),r=document.createRange(),rects=[];
  const iterator=document.createTreeWalker(n,NodeFilter.SHOW_TEXT);
  while(iterator.nextNode()){
   if(!iterator.currentNode.textContent.trim())continue;
   r.selectNodeContents(iterator.currentNode);
   for(const v of r.getClientRects())if(v.width)rects.push(v);
  }
  return {text:n.textContent,spill:Math.max(0,...rects.flatMap(v=>[b.left-v.left,v.right-b.right])),
   overlapsBoost:rects.some(v=>Math.min(v.right,boost.right)-Math.max(v.left,boost.left)>1&&
    Math.min(v.bottom,boost.bottom)-Math.max(v.top,boost.top)>1)};
 };
 return {root:parseFloat(getComputedStyle(h).fontSize),viewport:h.clientWidth,width:h.scrollWidth,
  client:t.clientWidth,scroll:t.scrollWidth,response:measure('#response'),status:measure('#status'),
  fps:measure('#fps'),boostWidth:boost.width,boostHeight:boost.height,
  scoresWidth:score.width};
}"""
ACK=re.compile(r'~[0-9]+ мс · отклик игры')

def exercise(browser,origin,large):
    with actor(browser,origin,320,True) as (p,events),actor(browser,origin,1280) as (peer,peer_events):
        if large:p.locator('html').evaluate('el=>el.style.fontSize="200%"')
        c=p.context.new_cdp_session(p)
        code=join(p,'ForegroundGuard',touch=True)
        assert join(peer,'ForegroundPeer',friend=code)==code
        expect(p.locator('#waiting-roster-list li')).to_have_count(2)
        with p.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/start-round')) as reply:
            p.locator('#round-start').tap()
        assert reply.value.status==200
        p.wait_for_function("() => qaControls.frame?.phase==='active'&&qaControls.frame?.self?.alive===true")
        btn=p.locator('#boost')
        expect(btn).to_be_enabled()
        btn.scroll_into_view_if_needed()
        x=center(btn,.5,.5)
        assert p.evaluate("""p=>{const el=document.elementFromPoint(p.x,p.y);return el?.id==='boost'||el?.closest('#boost')!==null;}""",x)
        with p.expect_response(lambda r:r.status==200 and r.request.method=='POST' and r.url.endswith('/input')
                    and r.request.post_data_json['boost'] is True) as boosted:
            c.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{**x,'id':32}]})
        seq=boosted.value.request.post_data_json['seq']
        p.wait_for_function('n=>qaControls.frame?.self?.ack>=n&&qaControls.frame?.self?.boost===true',arg=seq)
        with p.expect_response(lambda r:r.status==200 and r.request.method=='POST' and r.url.endswith('/input')
                    and r.request.post_data_json['boost'] is False) as released:
            c.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]})
        seq=released.value.request.post_data_json['seq']
        p.wait_for_function('n=>qaControls.frame?.self?.ack>=n&&qaControls.frame?.self?.boost===false',arg=seq)
        assert p.evaluate("qaControls.events.some(e=>e.kind==='pointerdown'&&e.target==='boost'&&e.trusted)")
        expect(p.locator('#response')).to_contain_text(ACK,timeout=5000)
        live=p.evaluate(PROBE)
        for who in (p,peer):expect(who.locator('#round-results li')).to_have_count(2,timeout=15000)
        assert result_list(p)==result_list(peer)
        final=p.evaluate(PROBE)
        assert events==['room','start-round'] and peer_events==['room']
        for geom in (live,final):
            assert geom['root']==(32 if large else 16) and geom['viewport']==320 and geom['width']==320,geom
            if baseline and large:
                assert geom['scroll']>geom['client']+30 and geom['response']['spill']>25,geom
            else:
                assert geom['scroll']<=geom['client']+1,geom
                for item in ('response','fps','status'):
                    assert geom[item]['spill']<=1 and not geom[item]['overlapsBoost'],geom
        assert live['boostWidth']>=44 and live['boostHeight']>=44
        return dict(width=320,height=844,font=live['root'],active=live,final=final,realTouchBoostAndReleaseAck=True,
                    finalListsEqual=True,cssomOnlyNotActualZoom=True)

with app(T) as origin,sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM'],
              args=['--no-proxy-server','--disable-dev-shm-usage']) as browser:
    out={'chromium':browser.version,'proof':[exercise(browser,origin,True)]}
    if not baseline:out['proof'].append(exercise(browser,origin,False))
    print(json.dumps(out,ensure_ascii=False))
