"""Actual local cookies and account GETs, with synthetic hidden/visible events."""
import json
import os
import select
import subprocess
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
ROOT=Path(__file__).resolve().parents[2]
NODE="""import {makePublicBeta} from './deploy/public-beta.mjs';
 const app=makePublicBeta({secure:false});
 app.listen(0,'127.0.0.1',()=>console.log(app.address().port));
 process.once('SIGTERM',()=>void app.stop());"""
def register(page,name):
    assert page.evaluate("""async username=>(await fetch('/api/account/register',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({username,password:'local-fixture-88425'})
    })).status""",name)==201

def check(browser,origin,width):
    context=browser.new_context(viewport={'width':width,'height':844})
    try:
        page=context.new_page()
        page.add_init_script("""(()=>{let fake=false;
          Object.defineProperty(document,'hidden',{get:()=>fake});
          window.syntheticProgressVisibility=value=>{fake=value;document.dispatchEvent(new Event('visibilitychange'));};})();""")
        page.goto(origin+'/',wait_until='domcontentloaded')
        register(page,'ProgressFirst'+str(width))
        progress_url=origin+'/api/account/progress'
        page.goto(origin+'/progress',wait_until='domcontentloaded')
        content=page.locator('#content');name=page.locator('#name')
        expect(content).to_be_visible()
        name.fill('Иней на Луне')
        page.evaluate('syntheticProgressVisibility(true)')
        expect(content).to_be_hidden()
        with page.expect_response(lambda r:r.url==progress_url and r.request.method=='GET'):
            page.evaluate('syntheticProgressVisibility(false)')
        expect(content).to_be_visible()
        expect(name).to_have_value('Иней на Луне')
        page.evaluate('syntheticProgressVisibility(true)')
        expect(content).to_be_hidden()
        other=context.new_page();other.goto(origin+'/',wait_until='domcontentloaded')
        register(other,'ProgressSecond'+str(width))
        other.close()
        writes=[]
        page.on('request',lambda r:writes.append(r.method) if r.method=='POST' else None)
        with page.expect_response(lambda r:r.url==progress_url and r.request.method=='GET'):
            page.evaluate('syntheticProgressVisibility(false)')
        expect(page.locator('#msg')).to_contain_text('Аккаунт изменился')
        expect(page.locator('#progress-reopen')).to_be_visible()
        expect(content).to_be_hidden();expect(name).to_have_value('')
        assert writes==[]
        page.locator('#progress-reopen').click()
        expect(content).to_be_visible();expect(page.locator('#balance')).to_have_text('100')
        expect(name).to_have_value('')
        return dict(engine=browser.version,width=width,draftForSameAccount=True,sharedCookieSwitch=True,
                    explicitReopen=True,noWrites=True,visibility='synthetic')
    finally:
        context.close()
if __name__=='__main__':
    child=subprocess.Popen(['node','--input-type=module','-e',NODE],cwd=ROOT,stdout=subprocess.PIPE,text=True)
    try:
        assert select.select([child.stdout],[],[],9)[0]
        origin='http://127.0.0.1:'+child.stdout.readline().strip()
        with sync_playwright() as pw:
            rows=[]
            for kind,key,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
                with getattr(pw,kind).launch(executable_path=os.environ[key]) as browser:rows.append(check(browser,origin,width))
            print(json.dumps(rows))
    finally:
        child.terminate();child.wait(8);assert child.returncode==0
