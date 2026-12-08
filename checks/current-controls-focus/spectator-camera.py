"""Loopback timed game: window follows a surviving snake after a wall collision."""
import json
import os
from pathlib import Path
import re
import select
import subprocess
from playwright.sync_api import expect, sync_playwright

HERE=Path(__file__).resolve().parent
# The minimap switches to screen pixels at the end of each render.
# Read the world transform at the arena-grid draw instead.
BOARD_CAPTURE="""(() => {
    const draw=CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage=function(image,...args){
        if(this.canvas.id==='board'&&args.length===4&&
           args[0]===0&&args[1]===0&&args[2]===1024&&args[3]===704){
            const t=this.getTransform();
            window.snakeWitnessWorldLeft=-t.e/t.a;
        }
        return draw.call(this,image,...args);
    };
})();"""

with subprocess.Popen(['node',str(HERE/'spectator-fixture.mjs')],stdout=subprocess.PIPE,
                      stderr=subprocess.PIPE,text=True) as server:
    try:
        assert select.select([server.stdout],[],[],9)[0]
        origin=json.loads(server.stdout.readline())['origin']
        assert re.fullmatch(r'http://127\.0\.0\.1:[1-9][0-9]{0,4}',origin)
        browser_name=os.environ.get('SNAKE_SPECTATOR_BROWSER','chromium')
        assert browser_name in ('chromium','webkit')
        with sync_playwright() as pw:
            launch=(lambda:pw.webkit.launch(headless=True,timeout=14000)) if browser_name=='webkit' else (
                lambda:pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),
                    headless=True,args=['--no-proxy-server','--disable-dev-shm-usage']))
            with launch() as browser:
                errors=[]
                def player(w,nick):
                    c=browser.new_context(viewport={'width':w,'height':844},has_touch=w<400,
                      is_mobile=w<400,service_workers='block')
                    c.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
                    p=c.new_page();p.on('pageerror',lambda e:errors.append(str(e)))
                    p.add_init_script(BOARD_CAPTURE)
                    p.goto(origin+'/',wait_until='domcontentloaded')
                    p.locator('input[name=nick]').fill(nick)
                    return p
                a,b=player(390,'ObserveFirst'),player(1280,'FarSurvivor')
                a.locator('#submit').tap()
                expect(a.locator('#status')).to_have_text('В сети')
                inputs=[]
                a.on('request',lambda r:inputs.append(1) if r.method=='POST' and r.url.endswith('/input') else None)
                room=a.locator('#room-code').inner_text()
                b.locator('#friend-code').fill(room);b.locator('#submit').click()
                expect(b.locator('#status')).to_have_text('В сети')
                expect(a.locator('#waiting-roster-list li')).to_have_count(2)
                expect(a.locator('#waiting-roster-list .waiting-roster-link')).to_have_count(0)
                with a.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/start-round')) as started:
                    a.locator('#round-start').tap()
                assert started.value.status==200,started.value.status
                for p in (a,b):expect(p.locator('#round-clock')).to_have_text(re.compile(r'^\d+:\d\d$'))
                overlay=a.locator('#overlay')
                expect(overlay).to_have_class(re.compile('is-spectating'))
                expect(a.locator('#overlay-text')).to_have_text('Столкновение со стеной · смотри до финала')
                expect(a.locator('#spectator-watch')).to_have_text('Смотришь: FarSurvivor')
                assert overlay.evaluate("""el=>getComputedStyle(el).pointerEvents==='none'&&
                   getComputedStyle(el).backgroundColor==='rgba(0, 0, 0, 0)'""")
                expect(a.locator('#boost')).to_be_disabled()
                expect(a.locator('#respawn')).to_be_hidden()
                a.wait_for_function('() => window.snakeWitnessWorldLeft>400',timeout=5500)
                x=round(a.evaluate('window.snakeWitnessWorldLeft'),2)
                issued=len(inputs)
                a.locator('#board').tap(position={'x':90,'y':110})
                a.wait_for_timeout(175)
                assert len(inputs)==issued,'a spectator cannot send movement'
                assert a.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
                expect(b.locator('#overlay')).not_to_have_class(re.compile('is-spectating'))
                for p in (a,b):expect(p.locator('#round-results li')).to_have_count(2,timeout=16000)
                final=lambda p:[row.replace(' (ты)','') for row in p.locator('#round-results li').all_text_contents()]
                assert final(a)==final(b)
                expect(a.locator('#result-context')).to_contain_text('Столкновение со стеной')
                expect(b.locator('#result-context')).not_to_contain_text('Столкновение со стеной')
                expect(a.locator('#spectator-watch')).to_be_hidden()
                expect(overlay).to_have_class(re.compile('has-results'))
                assert not errors,errors
                print(json.dumps({'engine':browser_name,'version':browser.version,
                   'viewports':[390,1280],'observedFarSurvivor':True,'spectatorWorldLeft':x,
                   'noRespawnOrBoost':True,'identicalFinal':True,'noDarkBoardScrim':True}))
    finally:
        server.terminate()
        try:
            server.wait(timeout=8)
        except subprocess.TimeoutExpired:
            server.kill()
