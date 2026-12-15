"""Loopback Chromium: an initial offline profile reloads without a focus change."""
import json
import os

from playwright.sync_api import expect, sync_playwright
from run import actor, app


def check(browser, origin, width):
    with actor(browser, origin, width) as (page, _):
        assert page.evaluate("""async width => (await fetch('/api/account/register',{
          method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({username:'ReconnectPilot'+width,password:'local-fixture-88425'})
        })).status""", width) == 201
        page.add_init_script("""(() => {
          if(location.pathname!=='/profile')return;
          window.reconnectWitness={online:0,focus:0};
          addEventListener('online',()=>reconnectWitness.online++);
          addEventListener('focus',()=>reconnectWitness.focus++);
        })();""")
        url=origin+'/api/account/me'
        reads=[]
        def intercept(route):
            reads.append(route.request.method)
            if len(reads)==1:
                route.abort('internetdisconnected')
            else:
                route.continue_()
        page.route(url, intercept)
        catalogs=[]
        def intercept_catalog(route):
            catalogs.append(route.request.method)
            if len(catalogs)==1:
                route.abort('internetdisconnected')
            else:
                route.continue_()
        page.route(origin+'/api/account/catalog',intercept_catalog)
        page.goto(origin+'/profile',wait_until='domcontentloaded')
        # The catalog can fail before the private shop becomes visible.
        expect(page.locator('#shop-catalog-status')).to_have_text('Не удалось загрузить облики.')
        retry=page.locator('#profile-read-retry')
        expect(retry).to_be_visible(timeout=5000)
        assert reads==['GET']
        baseline=page.evaluate('reconnectWitness.focus')
        page.context.set_offline(True)
        page.wait_for_function('!navigator.onLine')
        page.context.set_offline(False)
        page.wait_for_function('reconnectWitness.online===1')
        expect(page.locator('#nick')).to_have_text('ReconnectPilot'+str(width),timeout=2800)
        expect(page.locator('#balance')).to_have_text('Игровые монеты: 100')
        expect(retry).to_be_hidden()
        expect(page.locator('button[data-item-id=mint]')).to_have_text('Купить · 60',timeout=2800)
        expect(page.locator('#shop-catalog-retry')).to_be_hidden()
        assert reads==['GET','GET'] and catalogs==['GET','GET'],(reads,catalogs)
        assert page.evaluate('reconnectWitness.focus')==baseline
        return dict(width=width,onlineEvent=True,profileReads=reads,catalogReads=catalogs,noFocusChange=True)


if __name__=='__main__':
    with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app() as origin:
        print(json.dumps([check(browser,origin,width) for width in [390,1280]]),flush=True)
