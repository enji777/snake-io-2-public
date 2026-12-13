"""Public beta reward controls: real daily ledger, synthetic quest focus."""
import json
import os
import select
import subprocess
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

ROOT=Path(__file__).resolve().parents[2]
NODE="""import {makePublicBeta} from './deploy/public-beta.mjs';
 const app=makePublicBeta({secure:false});
 app.prependListener('request',(req,res)=>{
   if(req.method!=='POST'||req.url!='/api/account/daily')return;
   const end=res.end;
   res.end=function(...args){
     const timer=setTimeout(()=>{if(!this.destroyed)end.apply(this,args);},700);
     this.once('close',()=>clearTimeout(timer));return this;
   };
 });
 app.listen(0,'127.0.0.1',()=>console.log(app.address().port));
 process.once('SIGTERM',()=>void app.stop());"""

def check(browser,origin,width):
    context=browser.new_context(viewport={'width':width,'height':844})
    try:
        page=context.new_page()
        page.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
        errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
        page.goto(origin+'/',wait_until='domcontentloaded')
        assert page.evaluate("""async n=>(await fetch('/api/account/register',{
          method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({username:'RewardFocus'+n,password:'local-fixture-88425'})
        })).status""",width)==201
        page.goto(origin+'/progress',wait_until='domcontentloaded')
        balance=page.locator('#balance');daily=page.locator('#daily');title=page.locator('#daily-title')
        expect(balance).to_have_text('100')
        f=origin+'/api/account/daily'
        daily_posts=[]
        page.on('request',lambda r:daily_posts.append(r.method) if r.url==f else None)
        daily.focus();page.keyboard.press('Enter')
        expect(page.locator('#content')).to_have_attribute('aria-busy','true')
        expect(daily).to_have_attribute('aria-disabled','true')
        expect(daily).to_be_focused()
        page.keyboard.press('Enter')
        expect(title).to_be_focused()
        expect(balance).to_have_text('115')
        expect(daily).to_be_disabled()
        assert daily_posts==['POST']
        page.reload(wait_until='domcontentloaded')
        expect(balance).to_have_text('115')
        data=page.request.get(origin+'/api/account/progress').json()
        quest={'id':'fixture-key','title':'Проверка квеста','done':True,'claimed':False,'coins':5,'progress':1,'goal':1}
        page.route(origin+'/api/account/progress',lambda r:r.fulfill(status=200,json=dict(data,quests=[quest])))
        calls=[]
        def quest_reply(route):
            calls.append(route.request.post_data_json)
            route.fulfill(status=200,json=dict(data,balance=120,quests=[dict(quest,claimed=True)]))
        page.route(origin+'/api/account/quests/claim',quest_reply)
        page.reload(wait_until='domcontentloaded')
        row=page.locator('#quests li')
        action=row.locator('button')
        expect(action).to_be_enabled()
        action.focus();page.keyboard.press('Enter')
        expect(row).to_be_focused()
        expect(action).to_be_disabled()
        expect(balance).to_have_text('120')
        assert calls==[{'questId':'fixture-key'}] and not errors
        return dict(engine=browser.version,width=width,dailyFocus=True,oneActualDailyCredit=True,questFocus=True)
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
                with getattr(pw,kind).launch(executable_path=os.environ[key]) as browser:
                    rows.append(check(browser,origin,width))
            print(json.dumps(rows))
    finally:
        child.terminate();child.wait(8);assert child.returncode==0
