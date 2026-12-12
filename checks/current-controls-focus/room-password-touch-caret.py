"""Recognize only genuine taps in an owned local room-password draft."""
import json
import os
import subprocess
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
ROOT=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else Path(__file__).resolve().parents[2]
BIN=os.environ["SNAKE_QA_BROWSER"]
MODE=os.environ.get("SNAKE_QA_ENGINE","chromium")
def check(browser,root):
    results=[]
    for width,height in [(320,325),(390,430),(568,245),(1280,800)]:
        touch=width<600
        context=browser.new_context(viewport=dict(width=width,height=height),has_touch=touch,
                                    is_mobile=touch,service_workers='block')
        page=context.new_page()
        posts=[];errors=[]
        try:
            secret='fixture-pass'
            created=context.request.post(root+'/room',data={'mode':'timed','roomAccess':'password','roomPassword':secret,'nick':'PrivateFixture'})
            assert created.status==201
            code=created.json()['room']
            page.on('pageerror',lambda e:errors.append(str(e)))
            page.on('request',lambda r:posts.append(r.method) if r.url==root+'/room' and r.method=='POST' else None)
            page.goto(root+'/')
            page.locator('#room-directory summary').click()
            page.locator('button[data-room-code="'+code+'"]').click()
            inp=page.locator('#room-password')
            button=page.locator('#room-password-toggle')
            inp.fill(secret)
            selection=lambda:inp.evaluate('el=>[el.selectionStart,el.selectionEnd,el.selectionDirection]')
            # Insert before/after a real edit point rather than replacing from the end.
            inp.evaluate('el=>el.setSelectionRange(3,5,"backward")')
            expect(inp).to_be_focused()
            orig=selection();assert orig==[3,5,'backward']
            if touch:
                button.tap()
                expect(inp).to_have_attribute('type','text')
                assert inp.evaluate("el=>el.ownerDocument.activeElement===el"),(width,'tap moved focus off room password')
                page.wait_for_function("""()=>{const p=document.querySelector('#room-password');
                    return p.selectionStart===3&&p.selectionEnd===5&&p.selectionDirection==='backward';}""",timeout=1200)
                assert selection()==orig,(width,'tap lost password edit point',selection())
                assert inp.input_value()==secret and not posts
                button.tap()
                expect(inp).to_have_attribute('type','password')
                page.wait_for_function("""()=>{const p=document.querySelector('#room-password');
                    return p.selectionStart===3&&p.selectionEnd===5&&p.selectionDirection==='backward';}""",timeout=1200)
                assert inp.evaluate("el=>el.ownerDocument.activeElement===el") and selection()==orig,(width,'mask moved focus or caret')
                page.keyboard.insert_text('xy')
                expect(inp).to_have_value(secret[:3]+'xy'+secret[5:])
                inp.fill(secret)
                page.locator('#friend-code').focus()
                button.tap()
                expect(inp).to_have_attribute('type','text')
                assert inp.evaluate("el=>el.ownerDocument.activeElement!==el"),(width,'tap dragged focus into a different input')
                button.tap()
                expect(inp).to_have_attribute('type','password')
            else:
                button.focus()
                button.press('Enter')
                expect(inp).to_have_attribute('type','text')
                expect(button).to_be_focused()
                button.press('Space')
                expect(inp).to_have_attribute('type','password')
                expect(button).to_be_focused()
            assert inp.input_value()==secret and not posts and not errors
            with page.expect_response(lambda r:r.url==root+'/room' and r.request.method=='POST') as admitted:
                page.locator('#submit').click()
            assert admitted.value.status==201 and posts==['POST']
            expect(page.locator('#room-code')).to_have_text(code)
            results.append({'width':width,'height':height,'touch':touch,'focusPreserved':touch,'keyboardButtonFocus':not touch,'oneExplicitJoin':True})
        finally:
            context.close()
    return results

if __name__=='__main__':
    with subprocess.Popen(['node','--input-type=module','-e',"""
        import {makeUnifiedServer} from './server.mjs';
        const s=makeUnifiedServer({dbPath:':memory:'});
        s.listen(0,'127.0.0.1',()=>console.log(s.address().port));
        process.once('SIGTERM',()=>void s.stop());
    """],cwd=ROOT,stdout=subprocess.PIPE,text=True) as server:
        try:
            root='http://127.0.0.1:'+server.stdout.readline().strip()
            with sync_playwright() as pw:
                args=['--no-sandbox','--no-proxy-server'] if MODE=='chromium' else []
                with getattr(pw,MODE).launch(executable_path=BIN,args=args) as b:
                    print(json.dumps({'engine':b.version,'cases':check(b,root)}))
        finally:
            server.terminate()
            assert server.wait(timeout=10)==0
