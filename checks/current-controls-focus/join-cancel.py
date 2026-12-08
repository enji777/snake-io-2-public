"""Actual browser discards a pending admission; next normal click succeeds."""
import json
import os
from pathlib import Path
import re
import select
import subprocess
from playwright.sync_api import sync_playwright,expect

HERE=Path(__file__).resolve().parent
proc=subprocess.Popen(['node',str(HERE/'join-cancel-fixture.mjs')],stdin=subprocess.DEVNULL,
                       stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)

def read_line():
    assert select.select([proc.stdout],[],[],8)[0],'owned fixture step timed out'
    return proc.stdout.readline().strip()

try:
    origin=json.loads(read_line())['origin']
    assert re.fullmatch(r'http://127\.0\.0\.1:[1-9][0-9]{0,4}',origin)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),headless=True,
                                   args=['--no-proxy-server','--disable-dev-shm-usage'])
        ctx=browser.new_context(viewport={'width':1366,'height':768},service_workers='block')
        ctx.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
        old=ctx.new_page();old.goto(origin+'/',wait_until='domcontentloaded')
        old.locator('#room-mode').select_option('timed')
        old.locator('#submit').click()
        assert read_line()=='waiting_identity'
        old.close()
        assert read_line()=='closed_request'
        fresh=ctx.new_page();fresh.goto(origin+'/',wait_until='domcontentloaded')
        fresh.locator('#room-mode').select_option('timed')
        with fresh.expect_response(lambda r:r.url==origin+'/room' and r.request.method=='POST') as admitted:
            fresh.locator('#submit').click()
        assert admitted.value.status==201
        expect(fresh.locator('#game')).to_be_visible()
        expect(fresh.locator('#status')).to_have_text('В сети')
        ctx.close()
        print(json.dumps({'chromium':browser.version,'realTabClosedDuringIdentity':True,
                          'nextNormalAdmitted':True,'oneRoomLimit':1}))
        browser.close()
finally:
    if proc.poll() is None:proc.terminate()
    _,stderr=proc.communicate(timeout=9)
    assert proc.returncode==0,stderr
