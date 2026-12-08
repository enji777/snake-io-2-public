"""Loopback Chrome DPR transition with a genuinely unchanged backing canvas."""
import json,os,sys,re
from hashlib import sha256
from pathlib import Path
from playwright.sync_api import expect,sync_playwright

root=(Path(sys.argv[1]).resolve() if len(sys.argv)>1 else Path(__file__).resolve().parents[2]); baseline=len(sys.argv)>2 and sys.argv[2]=='baseline'
sys.path.insert(0,str(root/'checks/current-controls-focus'))
from run import actor,app,safe_heading

STAMP=re.compile(r"const TRAINING_REPORT_(?:UI|MOTION)_BUILD='([0-9a-f]{16})'")
DIM=r"""() => {
 const board=document.querySelector('#board'),fr=document.querySelector('#frame-detail');
 const rect=board.getBoundingClientRect();
 return {now:performance.now(),dpr:devicePixelRatio,w:board.width,h:board.height,cssW:rect.width,cssH:rect.height,
   connected:document.querySelector('#status').textContent==='В сети',detail:fr.textContent,
   visible:!document.hidden,active:qaControls.frame?.phase==='active'&&qaControls.frame?.self?.alive===true};
}"""
P95=re.compile(r'^95% интервалов ≤')
NO_WINDOW='Нет завершённого окна 3 с.'
WINDOW='Окно: 3 с.'
STALL=r"""() => new Promise(resolve=>requestAnimationFrame(()=>{
 setTimeout(()=>{
  const t=performance.now();
  while(performance.now()-t<635){}
  resolve(performance.now()-t);
 },0);
}))"""
def verify(browser,origin,stable):
    with actor(browser,origin,390,True) as (page,events):
        cd=page.context.new_cdp_session(page)
        def dpr(value):
            cd.send('Emulation.setDeviceMetricsOverride',{'mobile':True,'width':390,'height':844,'deviceScaleFactor':value})
            page.wait_for_function('n=>devicePixelRatio===n',arg=value)
        dpr(4 if stable else 3)
        options=page.locator('details.game-options>summary')
        options.tap(); pref=page.locator('#pref-frame-detail')
        expect(pref).not_to_be_checked()
        pref.tap()
        options.tap()
        page.locator('#solo').tap()
        expect(page.locator('#status')).to_have_text('В сети')
        page.locator('#round-start').tap()
        page.wait_for_function("() => qaControls.frame?.phase==='active'&&qaControls.frame?.self?.alive")
        expect(page.locator('#frame-detail')).to_be_visible(timeout=5000)
        safe_heading(page)
        started=page.evaluate(DIM)
        assert started['dpr']==(4 if stable else 3) and started['active'] and started['connected']
        if stable:
            expect(page.locator('#frame-detail')).to_have_text(P95,timeout=5000)
            end=page.evaluate(DIM)
            assert end['active'] and end['connected'] and end['now']-started['now']>=2800,end
            assert page.evaluate(STALL)>=635
            page.wait_for_timeout(145)
            end=page.evaluate(DIM)
            assert end['dpr']==4 and end['visible']
        else:
            page.wait_for_function('t=>performance.now()-t>=2190',arg=started['now'])
            split=page.evaluate(DIM)
            assert 2100<=split['now']-started['now']<2600 and split['active'] and split['connected'],(started,split)
            assert not P95.search(split['detail']),split
            dpr(4)
            changed=page.evaluate(DIM)
            assert split['dpr']==3 and changed['dpr']==4,(split,changed)
            assert all(split[k]==changed[k] for k in ('w','h','cssW','cssH')),(split,changed)
            assert changed['active'] and changed['connected'] and changed['visible'],changed
            page.wait_for_function('t=>performance.now()-t>=1310',arg=changed['now'])
            end=page.evaluate(DIM)
            assert end['active'] and end['connected'] and end['visible'],end
            assert end['now']-changed['now']<1800 and end['now']-started['now']>3400,(end,changed,started)
            assert bool(P95.search(end['detail'])) is baseline,end
            assert all(split[k]==end[k] for k in ('w','h','cssW','cssH')),(split,end)
        page.evaluate("""() => {
          const room=JSON.parse(sessionStorage.getItem('snake.resume.v1')).room;
          (window.qaControlsExpectedClosedStreams ??= new Set()).add('/room/'+room+'/stream');
        }""")
        page.locator('#leave').tap()
        expect(page.locator('#lobby')).to_be_visible()
        if not page.locator('details.game-options').evaluate('el=>el.open'): options.tap()
        report=page.locator('#frame-report')
        expect(report).to_be_visible()
        value=report.input_value()
        client,motion=[STAMP.search((root/'online/public'/name).read_text())[1] for name in ('client.js','motion.js')]
        assert 'Формат отчёта: training-v2 · Клиент: '+client+' · Модуль замера: '+motion in value,value
        has_window=WINDOW in value
        assert has_window==(stable or baseline),value
        if has_window:
            assert f'Буфер отрисовки: {end["w"]}×{end["h"]} px · DPR 4' in value,value
            assert 'Размер арены на странице:' in value and 'Это не частота экрана и не пинг.' in value,value
        else:
            assert NO_WINDOW in value,value
        if stable:
            match=re.search(r'Паузы на переднем плане \(>500 мс\): 1 · самая длинная (\d+) мс\.',value)
            assert match and 560<=int(match[1])<950,value
            assert 'Эффекты: обычные' in value,value
        return dict(stableDpr4=stable,actualBufferUnchanged=not stable,reportWindow=has_window,
                    geometry=dict(css=[end['cssW'],end['cssH']],buffer=[end['w'],end['h']],dpr=end['dpr']),
                    activeDurationMs=round(end['now']-started['now']),
                    newDprDurationMs=None if stable else round(end['now']-changed['now']),
                    injectedPausePreserved=stable,compiledIdentityVerified=True,report=value)
with app() as origin,sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM'],
              args=['--no-proxy-server','--disable-dev-shm-usage']) as browser:
    out={'chromium':browser.version,'baseline':baseline,'scenes':[verify(browser,origin,False)],
         'clientSha256':sha256((root/'online/public/client.js').read_bytes()).hexdigest()}
    if not baseline:out['scenes'].append(verify(browser,origin,True))
    print(json.dumps(out,ensure_ascii=False))
