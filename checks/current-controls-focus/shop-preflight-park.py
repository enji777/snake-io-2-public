"""Loopback: a delayed shop identity check cannot send a debit after a tab park."""
import json
import os
from pathlib import Path
import runpy

from playwright.sync_api import expect, sync_playwright

helpers=runpy.run_path(str(Path(__file__).with_name('shop-reply-timeout.py')))
PARK="dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))"
SHOW="dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))"


def check(browser,origin,audit,width,edge):
    p=helpers['panel'](browser,origin,width,'ShopPark'+edge.title())
    try:
        p.evaluate("""() => {
          const fetcher=fetch;
          window.shopParkQA={hold:false,release:null,posts:0};
          window.fetch=(url,options)=>{
            const q=shopParkQA;
            if(url==='/api/account/buy')q.posts++;
            if(url!=='/api/account/me'||!q.hold)return fetcher(url,options);
            q.hold=false;
            return fetcher(url,options).then(reply=>new Promise(resolve=>{
              q.release=()=>resolve(reply);
              document.body.dataset.qaShopPreflight='yes';
            }));
          };
        }""")
        item=p.locator('button[data-item-id=mint]')
        item.click()
        p.evaluate('shopParkQA.hold=true')
        p.locator('#shop-accept').click()
        expect(p.locator('body')).to_have_attribute('data-qa-shop-preflight','yes')
        if edge=='park':
            p.evaluate(PARK+';'+SHOW)
        else:
            p.evaluate("""() => {
              Object.defineProperty(navigator,'onLine',{configurable:true,value:false});
              dispatchEvent(new Event('offline'));
              delete navigator.onLine;
              dispatchEvent(new Event('online'));
            }""")
        p.evaluate('shopParkQA.release()')
        expect(p.locator('#status')).to_have_text('Покупка не отправлена. Если облик ещё нужен, подтверди покупку заново.')
        assert p.evaluate('shopParkQA.posts')==0
        assert audit()=={'balances':[100],'items':[],'debits':[]}
        expect(p.locator('#shop-confirm')).to_be_hidden()
        item.click()
        p.locator('#shop-accept').click()
        expect(p.locator('#balance')).to_have_text('Игровые монеты: 40')
        assert p.evaluate('shopParkQA.posts')==1
        assert audit()=={'balances':[40],'items':['mint'],'debits':[-60]}
        return dict(engine=browser.browser_type.name,width=width,edge=edge,
                    zeroLateDebit=True,freshConfirmationOneDebit=True)
    finally:
        p.context.close()


if __name__=='__main__':
    with sync_playwright() as pw:
        for engine,width,exe in [('chromium',320,os.environ['CHROMIUM']),('webkit',390,os.environ['QA_WEBKIT'])]:
            with getattr(pw,engine).launch(executable_path=exe) as browser:
                for edge in ('park','offline'):
                    with helpers['app']() as (origin,audit):
                        print(json.dumps(check(browser,origin,audit,width,edge)),flush=True)
