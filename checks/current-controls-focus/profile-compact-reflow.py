"""Compact wide/short Chromium profile with 200% text sizing, not hardware QA."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import app,actor


def inspect(page,loc):
    return loc.evaluate('''node=>{
      const w=node.ownerDocument.documentElement.clientWidth;
      const r=node.getBoundingClientRect();
      return {w,inner:node.clientWidth,scroll:node.scrollWidth,x:r.x,right:r.right,h:r.height};
    }''')


def fixture(browser,origin,width,probe):
    with actor(browser,origin,width,width<400) as (page,events):
        page.locator('#shell-account-button').click()
        frame=page.frame_locator('#shell-profile-frame')
        frame.locator('#auth input[name=username]').fill(f'CompactReflowQA{width}')
        frame.locator('#auth input[name=password]').fill('temporary-compact-reflow-password')
        with page.expect_response(lambda r:r.url.endswith('/api/account/register')) as registered:
            frame.locator('#auth [value=register]').click()
        assert registered.value.status==201
        frame.locator('html').evaluate("e=>e.style.fontSize='200%'")
        shop=frame.locator('#shop')
        expect(frame.locator('#items li').first).to_be_visible()
        item=frame.locator('#items li').first
        buy=item.locator('button').first
        observations={name:inspect(page,loc) for name,loc in
                    (('page',frame.locator('html')),('profile',frame.locator('#profile')),
                     ('links',frame.locator('#profile-links')),('shop',shop),('firstRow',item),('buy',buy))}
        bad=[name for name,r in observations.items() if r['scroll']>r['inner']+1 or r['right']>r['w']+1]
        if probe and bad:
            print(frame.locator('#shop').evaluate('''s=>[...s.querySelectorAll('*')].filter(el=>el.clientWidth
              &&(el.scrollWidth>el.clientWidth+1||el.getBoundingClientRect().right>s.getBoundingClientRect().right+1))
              .map(el=>[el.tagName,el.id,el.className,el.clientWidth,el.scrollWidth,el.textContent.slice(0,40)]).slice(0,12)'''))
        if not probe:
            assert not bad,(width,bad,observations)
            assert observations['buy']['h']>=44
            buy.click()
            confirmation=frame.locator('#shop-confirm')
            expect(confirmation).to_be_visible()
            assert inspect(page,confirmation)['right']<=observations['page']['w']+1
            frame.locator('#shop-cancel').click()
            expect(confirmation).to_be_hidden()
            ally=frame.locator('#balance')
            expect(ally).to_have_text('Игровые монеты: 100')
            expect(buy).to_be_focused()
        return {'width':width,'overflow':bad, 'textSizePercent':200, 'physicalDevice':False}


if __name__=='__main__':
    with app() as origin,sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),
            args=['--no-proxy-server','--disable-dev-shm-usage'])
        print(json.dumps([fixture(browser,origin,w,os.getenv('QA_REPORT_ONLY')=='1') for w in (320,390)]))
        browser.close()
