"""Loopback training diagnostics: bounded, comparable windows, not display Hz."""
import importlib.util
import json
import os
from pathlib import Path
import re
from playwright.sync_api import expect, sync_playwright
from run import actor, app

helper=importlib.util.spec_from_file_location('frame_stalls',Path(__file__).with_name('frame-stalls-report.py'))
support=importlib.util.module_from_spec(helper)
helper.loader.exec_module(support)

def check(browser,origin,width,resize):
    with actor(browser,origin,width,touch=True) as (page,events):
        settings=page.locator('#arcade-settings')
        settings.locator('summary').press('Enter')
        page.locator('#open-measured-training').press('Enter')
        expect(page.locator('#status')).to_have_text('В сети')
        page.locator('#round-start').press('Enter')
        page.wait_for_function("()=>qaControls.frame?.phase==='active'&&qaControls.frame.self?.alive")
        detail=page.locator('#frame-detail')
        windows=lambda:detail.get_attribute('data-timing-windows')
        if not resize:
            support.avoid_walls(page,lambda:windows()=='3',duration=13)
        else:
            support.avoid_walls(page,lambda:windows()=='2',duration=10)
            page.set_viewport_size({'width':844,'height':width})
            support.avoid_walls(page,lambda:windows()=='1',duration=7)
        support.leave(page)
        report=page.locator('#frame-report').input_value()
        assert 'Это не частота экрана и не пинг.' in report
        if resize:
            assert 'Последние окна' not in report,report
            assert 'Ориентация страницы: горизонтальная' in report,report
        else:
            assert 'Ориентация страницы: вертикальная' in report,report
            assert 'Последние окна по 3 с в тех же условиях (включая замер выше): 3.' in report
            assert len(re.findall(r'^Окно [123]: \d+ кадров/с · p95 \d+ мс',report,re.M))==3,report
        assert events==['room','start-round','leave'],events
        return dict(engine=browser.browser_type.name,width=width,separateWindows=True,geometryReset=resize)

if __name__=='__main__':
    with sync_playwright() as pw:
        for engine,width,exe,resize in [('chromium',320,os.environ['CHROMIUM'],False),('webkit',390,os.environ['QA_WEBKIT'],True)]:
            if engine not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            with getattr(pw,engine).launch(executable_path=exe) as browser,app('training-window-fixture.mjs') as origin:
                print(json.dumps(check(browser,origin,width,resize)),flush=True)
