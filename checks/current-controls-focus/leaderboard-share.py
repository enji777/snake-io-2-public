"""Loopback: share only validated filters, retry safely, no extra requests."""
import os
import json
from playwright.sync_api import expect, sync_playwright
from run import actor, app

CLIPBOARD="""()=>{
 const data=window.shareTest={calls:[],mode:'held'};
 Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText(value){
  data.calls.push(value);
  if(data.mode==='held')return new Promise(resolve=>{data.release=resolve;});
  if(data.mode==='blocked')return Promise.reject(new Error('local denied'));
  return Promise.resolve();
 }}});
}"""

def scenario(browser,origin,width):
    with actor(browser,origin,width,touch=True) as (page,events):
        page.goto(origin+'/leaderboard?period=day&arena=ice&tracking=ignored#test',wait_until='domcontentloaded')
        page.evaluate(CLIPBOARD)
        share=page.locator('#board-share')
        status=page.locator('#board-share-status')
        field=page.locator('#board-share-url')
        expect(page.get_by_role('table')).to_have_accessible_name('Последние 24 часа · Лёд')
        assert page.evaluate('document.documentElement.scrollWidth===innerWidth')
        share.tap()
        expect(share).to_have_attribute('aria-disabled','true')
        share.dispatch_event('click')
        assert page.evaluate('shareTest.calls')==[origin+'/leaderboard?period=day&arena=ice']
        page.get_by_role('button',name='Всё время',exact=True).tap()
        expect(page.get_by_role('table')).to_have_accessible_name('Всё время · Лёд')
        expect(share).to_have_attribute('aria-disabled','true')
        share.dispatch_event('click')
        assert len(page.evaluate('shareTest.calls'))==1
        page.evaluate("async()=>{shareTest.release();await Promise.resolve();shareTest.mode='blocked';}")
        expect(share).not_to_have_attribute('aria-disabled','true')
        expect(status).to_be_empty()
        expect(field).to_be_hidden()
        share.focus()
        share.press('Enter')
        expect(field).to_have_value(origin+'/leaderboard?period=all&arena=ice')
        expect(field).to_be_focused()
        assert field.evaluate('e=>e.selectionStart===0&&e.selectionEnd===e.value.length')
        assert not events
        page.go_back()
        expect(field).to_be_hidden()
        page.evaluate("()=>{shareTest.mode='success';}")
        share.tap()
        expect(status).to_contain_text('скопирована')
        assert page.evaluate('shareTest.calls')[-1]==origin+'/leaderboard?period=day&arena=ice'
        assert not events
        print(json.dumps({'engine':browser.browser_type.name,'width':width,
              'canonicalFiltersOnly':True,'manualFallback':True,'staleFeedbackIgnored':True}),flush=True)

if __name__=='__main__':
    with sync_playwright() as pw,app('public-short-lobby-fixture.mjs') as origin:
        for engine,env,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
            with getattr(pw,engine).launch(executable_path=os.environ[env]) as browser:
                scenario(browser,origin,width)
