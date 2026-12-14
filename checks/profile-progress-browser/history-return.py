"""Loopback: interrupted history filter can be retried without losing last results."""
import os, subprocess, sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

root = Path(sys.argv[1]) if len(sys.argv)>1 else Path(__file__).resolve().parents[2]
fixture="""import {makeUnifiedServer} from './server.mjs';
const s=makeUnifiedServer({dbPath:':memory:'});
s.listen(0,'127.0.0.1',()=>console.log(s.address().port));"""
with subprocess.Popen(['node','--input-type=module','-e',fixture],cwd=root,text=True,stdout=subprocess.PIPE) as proc:
    try:
        origin='http://127.0.0.1:'+str(int(proc.stdout.readline()))
        with sync_playwright() as pw:
            for engine,key,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
                with getattr(pw,engine).launch(executable_path=os.environ[key]) as browser:
                    ctx=browser.new_context(viewport={'width':width,'height':650},has_touch=True,is_mobile=True)
                    assert ctx.request.post(origin+'/api/account/register',data={
                        'username':'HistoryReturn'+engine,'password':'disposable-history-verify',
                    }).status==201
                    account=str(ctx.request.get(origin+'/api/account/me').json()['id'])
                    page=ctx.new_page()
                    def regular_history(route):
                        arena=route.request.url.split('arena=')[-1]
                        route.fulfill(headers={'X-Snake-Account-Id':account},json={'nextCursor':None,'matches':[
                            {'time':9876543210,'arena':arena,'rank':1,'players':2,'score':9,'coins':10}
                        ]})
                    page.route('**/api/account/history?*',regular_history)
                    page.add_init_script("""(() => {
                      const fetchNow=window.fetch.bind(window);
                      window.iceReads=0;
                      window.fetch=(url,options)=>{
                        if(String(url).includes('/api/account/history?arena=ice')&&++window.iceReads===1)
                          return new Promise(resolve=>{window.heldHistory={resolve,signal:options.signal};});
                        return fetchNow(url,options);
                      };
                    })()""")
                    page.goto(origin+'/profile')
                    select, rows, retry=map(page.locator,['#history-arena','#matches','#history-filter-retry'])
                    select.select_option('night')
                    expect(rows).to_contain_text('Ночной биом')
                    select.select_option('ice')
                    page.wait_for_function('iceReads===1')
                    page.evaluate("""() => {
                      Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});
                      document.dispatchEvent(new Event('visibilitychange'));
                      window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));
                      delete document.visibilityState;
                      document.dispatchEvent(new Event('visibilitychange'));
                      window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
                    }""")
                    assert page.evaluate('heldHistory.signal.aborted'), 'paused tab did not retire the pending filter'
                    expect(retry).to_have_text('Повторить: Лёд')
                    expect(retry).to_be_visible()
                    expect(select).to_have_value('night')
                    expect(rows).to_contain_text('Ночной биом')
                    assert page.evaluate('iceReads')==1, 'resume silently reapplied the filter'
                    retry.press('Enter')
                    expect(rows).to_contain_text('Лёд')
                    expect(select).to_have_value('ice')
                    expect(select).to_be_focused()
                    page.evaluate("""id => heldHistory.resolve(new Response(JSON.stringify({nextCursor:null,matches:[
                      {time:9876543210,arena:'ice',rank:2,players:2,score:777,coins:0}
                    ]}),{headers:{'X-Snake-Account-Id':id}}))""",account)
                    page.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
                    expect(rows).not_to_contain_text('777')
                    expect(rows).to_contain_text('Еда: 9')
                    assert page.evaluate('iceReads')==2
                    print(engine,width,'retained old rows; explicit retry won over late response')
    finally:
        proc.terminate()
