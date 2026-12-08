"""Loopback actual Chromium profile, same DOM cards across real GET and real mutations."""
import json,os,secrets,sys
from hashlib import sha256
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect,sync_playwright

root=(Path(sys.argv[1]).resolve() if len(sys.argv)>1 else Path(__file__).resolve().parents[2]); baseline=len(sys.argv)>2 and sys.argv[2]=='baseline'
sys.path.insert(0,str(root/'checks/current-controls-focus'))
from run import app

MARK="""el=>{
 const d=el.ownerDocument,w=d.defaultView,list=d.querySelector('#items');
 const probe=w.stableShopQa={list,node:el,row:el.closest('li'),all:[...list.children],mutations:0};
 probe.o=new MutationObserver(records=>probe.mutations+=records.length);
 probe.o.observe(list,{childList:true,subtree:true,attributes:true,characterData:true});
}"""
EVIDENCE="""el=>{
 const d=el.ownerDocument,q=d.defaultView.stableShopQa,l=d.querySelector('#items');
 return {sameList:l===q.list,sameItem:el===q.node,sameRow:el.closest('li')===q.row,
  oldConnected:q.node.isConnected,allSame:[...l.children].length===q.all.length&&q.all.every((n,i)=>n===l.children[i]),
  sameFocusedNode:d.activeElement===q.node,logicalFocus:d.activeElement===el,mutations:q.mutations};
}"""
FOCUS_REFRESH="el=>el.ownerDocument.defaultView.dispatchEvent(new Event('focus'))"

def exercise(browser,origin,width,touch,embedded):
    context=browser.new_context(viewport={'width':width,'height':844},has_touch=touch,
           is_mobile=touch,locale='ru-RU',service_workers='block')
    context.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
    try:
        page=context.new_page();page.set_default_timeout(7000)
        writes=[];errors=[]
        page.on('pageerror',lambda e:errors.append(type(e).__name__))
        page.on('request',lambda r:writes.append(urlsplit(r.url).path.rsplit('/',1)[1])
            if r.method=='POST' and r.url.startswith(origin+'/api/account/') else None)
        def activate(target):
            if touch:target.tap()
            else:target.press('Enter')
        def mutate(target,operation,status):
            with page.expect_response(lambda r:r.request.method=='POST' and r.url==origin+'/api/account/'+operation) as reply:
                activate(target)
            assert reply.value.status==status,reply.value.status
        page.goto(origin+('/' if embedded else '/profile'),wait_until='domcontentloaded')
        if embedded:
            activate(page.locator('#shell-account-button'))
            profile=page.frame_locator('#shell-profile-frame')
        else:profile=page
        profile.locator('#auth [name=username]').fill('Loopback'+secrets.token_hex(4))
        profile.locator('#auth [name=password]').fill(secrets.token_urlsafe(18))
        mutate(profile.locator('#auth [value=register]'),'register',201)
        balance=profile.locator('#balance')
        mint=profile.locator('button[data-item-id=mint]')
        row=mint.locator('..')
        expect(balance).to_have_text('Игровые монеты: 100')
        expect(mint).to_have_text('Купить · 60')
        assert mint.bounding_box()['height']>=44
        def unchanged(card,repeats):
            card.focus()
            card.evaluate(MARK)
            for _ in range(repeats):
                with page.expect_response(lambda r:r.request.method=='GET' and r.url==origin+'/api/account/me') as accepted:
                    card.evaluate(FOCUS_REFRESH)
                assert accepted.value.status==200
                # Allow response validation and DOM callbacks to settle.
                card.evaluate('el=>new Promise(resolve=>el.ownerDocument.defaultView.requestAnimationFrame(()=>el.ownerDocument.defaultView.requestAnimationFrame(resolve)))')
            return card.evaluate(EVIDENCE)
        before=unchanged(mint,2)
        assert before['sameList'] and before['logicalFocus'],before
        if baseline:
            assert not before['sameItem'] and not before['oldConnected'] and before['mutations']>0,before
            return dict(width=width,embedded=embedded,unchangedRefreshNeedlesslyReplacedCard=True,changes=before['mutations'])
        assert all(before[k] for k in ('sameItem','sameRow','allSame','oldConnected','sameFocusedNode')) and before['mutations']==0,before
        assert writes==['register']
        activate(mint)
        expect(profile.locator('#shop-cancel')).to_be_focused()
        mutate(profile.locator('#shop-accept'),'buy',200)
        expect(balance).to_have_text('Игровые монеты: 40')
        expect(mint).to_have_text('Выбрать')
        expect(mint).to_be_focused()
        mutate(mint,'equip',200)
        expect(balance).to_have_text('Игровые монеты: 40')
        expect(mint).to_have_text('Выбран')
        expect(mint).to_be_disabled()
        expect(row).to_be_focused()
        equipped=unchanged(row,1)
        assert all(equipped[k] for k in ('sameItem','sameRow','allSame','oldConnected','sameFocusedNode')) and equipped['mutations']==0,equipped
        assert writes==['register','buy','equip']
        mutate(profile.locator('#logout'),'logout',200)
        expect(profile.locator('#auth [name=username]')).to_be_visible()
        expect(profile.locator('#items>li')).to_have_count(0)
        assert writes==['register','buy','equip','logout'] and not errors,(writes,errors)
        return dict(width=width,embedded=embedded,unchangedRefreshes=3,preservedEveryShopNodeAndFocus=True,shopMutations=0,
                    realBuyAndEquipUpdated=True,exactSingleDebit=60,staleShopClearedOnLogout=True)
    finally:context.close()

with app() as origin,sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM'],
              args=['--no-proxy-server','--disable-dev-shm-usage']) as browser:
    out={'chromium':browser.version,'proof':[exercise(browser,origin,320,True,True)],
         'panelSha256':sha256((root/'accounts/panel.js').read_bytes()).hexdigest()}
    if not baseline:out['proof'].append(exercise(browser,origin,1280,False,False))
    print(json.dumps(out,ensure_ascii=False))
