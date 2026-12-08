"""Loopback HTTP test of the prototype. Not installed in the game server."""
import json
import os
from pathlib import Path
import subprocess
from playwright.sync_api import expect, sync_playwright

fixture=subprocess.Popen(['node',str(Path(__file__).with_name('prototype-fixture.mjs'))],
                          stdout=subprocess.PIPE,text=True)
try:
    origin=json.loads(fixture.stdout.readline())['origin']
    reports=[]
    with sync_playwright() as pw:
        for engine,width in [('chromium',320),('webkit',768)]:
            config={'executable_path':os.environ['CHROMIUM']} if engine=='chromium' else {}
            with getattr(pw,engine).launch(**config) as browser:
                page=browser.new_page(viewport={'width':width,'height':650})
                blocks=[];room_calls=[]
                page.on('response',lambda r:blocks.append(r.url) if r.status==404 and '/_snake-ui/' in r.url else None)
                page.on('request',lambda r:room_calls.append(r.url) if r.method=='POST' and r.url==origin+'/room' else None)
                page.goto(origin+'/coherent-before')
                expect(page.locator('#version')).to_have_text('before')
                expect(page.locator('#bundle-load-notice')).to_be_hidden()
                for path,member in [('forward','state.js'),('rollback','bundle-start.js')]:
                    count=len(room_calls)
                    page.goto(origin+'/'+path)
                    expect(page.locator('#bundle-load-notice')).to_be_visible()
                    assert page.locator('main').evaluate('e=>e.inert')
                    assert any(url.endswith('/'+member) for url in blocks)
                    assert len(room_calls)==count
                    with page.expect_navigation():
                        page.get_by_role('link',name='Обновить').click()
                    expect(page.locator('#version')).to_have_text('after')
                    expect(page.locator('#bundle-load-notice')).to_be_hidden()
                    assert len(room_calls)==count
                    with page.expect_response(lambda r:r.url==origin+'/room' and r.status==204):
                        page.get_by_role('button',name='Войти').click()
                    assert len(room_calls)==count+1
                reports.append({'engine':browser.version,'width':width,'forwardMissingDependencyBlocked':True,
                                'rollbackMissingEntryBlocked':True,'explicitRecoveryAndAdmission':True})
    print(json.dumps(reports))
finally:
    fixture.terminate();fixture.wait(timeout=8)
