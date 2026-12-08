"""Reflow/layout checks in Chromium over an isolated local app, not physical devices or actual browser zoom."""
from pathlib import Path
import json
import os
import re
import select
import subprocess
from playwright.sync_api import sync_playwright, expect
ROOT=Path(__file__).resolve().parents[2]
START="""
import {makeUnifiedServer} from './server.mjs';
const a=makeUnifiedServer({dbPath:':memory:',roundOptions:{seconds:20,countdown:.3}});
a.listen(0,'127.0.0.1',()=>console.log(a.address().port));
process.once('SIGTERM',()=>void a.stop());
"""
app=subprocess.Popen(['node','--disable-warning=ExperimentalWarning','--input-type=module','-e',START],cwd=ROOT,stdout=subprocess.PIPE,text=True)
try:
    if not select.select([app.stdout],[],[],8)[0]: raise RuntimeError('fixture_not_ready')
    origin='http://127.0.0.1:'+str(int(app.stdout.readline()))
    cases=[(768,1024,True),(768,480,True),(1366,768,False),(1366,480,False),(683,384,False)]
    result=[]
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),args=['--disable-background-networking','--no-proxy-server'])
        for width,height,touch in cases:
            ctx=browser.new_context(viewport={'width':width,'height':height},is_mobile=touch,has_touch=touch)
            errors=[]
            page=ctx.new_page()
            page.on('pageerror',lambda exc: errors.append(type(exc).__name__))
            def route(r):
                if r.request.url.startswith(origin+'/'):r.continue_()
                else:r.abort()
            ctx.route('**/*',route)
            try:
                page.goto(origin)
                expect(page.locator('#lobby')).to_be_visible()
                assert page.evaluate('document.documentElement.scrollWidth===innerWidth')
                page.locator('#shell-account-button').click()
                dialog=page.locator('#shell-profile')
                expect(dialog).to_be_visible()
                iframe=page.frame_locator('#shell-profile-frame')
                expect(iframe.locator('#auth')).to_be_visible()
                assert iframe.locator('body').evaluate('body => body.scrollWidth<=body.clientWidth+1')
                close=dialog.get_by_role('button',name='Закрыть профиль')
                expect(close).to_be_visible()
                if not touch:
                    page.keyboard.press('Escape')
                else:
                    close.tap()
                expect(dialog).to_be_hidden()
                expect(page.locator('#shell-account-button')).to_be_focused()
                page.locator('#solo').click()
                expect(page.locator('#status')).to_contain_text('В сети')
                with page.expect_response(lambda r:r.url.endswith('/start-round')) as reply:
                    page.locator('#round-start').click()
                assert reply.value.status==200
                expect(page.locator('#round-clock')).to_have_text(re.compile(r'^\d+:\d\d$'))
                page.evaluate('window.scrollTo(0,0)')
                m=page.evaluate("""() => {
                  const boost=document.querySelector('#boost'),board=document.querySelector('#board');
                  const p=boost.getBoundingClientRect(),b=board.getBoundingClientRect();
                  return {layout:innerWidth, scroll:document.documentElement.scrollWidth,
                    board:[Math.round(b.width),Math.round(b.height)],
                    boost:[Math.round(p.width),Math.round(p.height)], boostBottom:Math.round(p.bottom)};
                }""")
                assert m['layout']==m['scroll']==width,m
                assert m['boost'][0]>=44 and m['boost'][1]>=44,m
                assert m['boostBottom']<=height,m
                boost=page.locator('#boost')
                expect(boost).to_be_in_viewport(ratio=1)
                if not touch:
                    pos=boost.bounding_box()
                    cx,cy=pos['x']+pos['width']/2,pos['y']+pos['height']/2
                    page.mouse.move(cx,cy);page.mouse.down()
                    expect(boost).to_have_attribute('aria-pressed','true')
                    page.mouse.up()
                    expect(boost).to_have_attribute('aria-pressed','false')
                assert not errors,errors
                result.append({'viewport':[width,height],'touch':touch,'profileFocusReturned':True,**m})
            finally:ctx.close()
        print(json.dumps({'chromium':browser.version,'scope':'isolated local actual Chromium, half CSS viewport not browser zoom', 'cases':result}),flush=True)
        browser.close()
finally:
    app.terminate()
    assert app.wait(timeout=8)==0
