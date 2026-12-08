"""One real portable installation, compare normal launch → pinned launch."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import select
import shutil
import socket
import subprocess
import sys
import tempfile
from playwright.sync_api import expect, sync_playwright
ROOT=Path(__file__).resolve().parents[2]

@contextmanager
def launcher(project,port,pinned):
    args=dict(os.environ,PORT=str(port),SNAKE_NO_OPEN='1',SNAKE_LOCAL_PINNED_UI=str(int(pinned)))
    with tempfile.TemporaryFile() as logs:
        process=subprocess.Popen(['node',str(project/'launcher.mjs')],cwd=project.parent,
                                 env=args,stdout=subprocess.PIPE,stderr=logs,text=True)
        try:
            assert select.select([process.stdout],[],[],8)[0], 'no launcher address'
            for _ in range(8):
                match=re.search(r'http://127\.0\.0\.1:[0-9]+/',process.stdout.readline())
                if match: break
            else:
                raise RuntimeError('no launcher address')
            assert match.group()==f'http://127.0.0.1:{port}/'
            yield match.group()
        finally:
            process.terminate();process.communicate(timeout=10)
            assert process.returncode==0

def reserved_port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0))
        return sock.getsockname()[1]

def profile(page):
    page.locator('#shell-account-button').click()
    expect(page.locator('#shell-profile')).to_be_visible()
    return page.frame_locator('#shell-profile-frame')

def classic(page):
    page.locator('#shell-classic-button').click()
    expect(page.locator('#shell-classic')).to_be_visible()
    f=page.frame_locator('#shell-classic-frame')
    expect(f.locator('#go')).to_have_text('Играть')
    return f

def check(browser,width):
    with tempfile.TemporaryDirectory(prefix='snake-launcher-pinned-mode-') as name:
        project=Path(name)/'game'
        shutil.copytree(ROOT,project,ignore=shutil.ignore_patterns('.git','data','node_modules','__pycache__'))
        port=reserved_port()
        base=f'http://127.0.0.1:{port}/'
        ctx=browser.new_context(viewport={'width':width,'height':750},locale='ru-RU')
        resources=[]
        ctx.route('**/*',lambda route:route.continue_() if route.request.url.startswith(base) else route.abort())
        page=ctx.new_page()
        page.on('pageerror',lambda e:resources.append(type(e).__name__))
        with launcher(project,port,False) as origin:
            page.goto(origin)
            expect(page.locator('#bundle-load-notice')).to_have_count(0)
            p=profile(page)
            auth=p.locator('#auth')
            expect(auth).to_be_visible()
            auth.locator('[name=username]').fill('PinnedProofAccount')
            auth.locator('[name=password]').fill('synthetic-pinned-pass-2026')
            auth.locator('button[value=register]').click()
            expect(p.locator('#balance')).to_have_text('Игровые монеты: 100')
            item=p.locator('#items button[data-item-id=mint]')
            item.click();p.locator('#shop-accept').click()
            expect(item).to_have_text('Выбрать');item.click()
            expect(p.locator('#equipped')).to_have_text('Текущий облик: Мята')
            page.locator('[data-shell-close=shell-profile]').click()
            expect(page.locator('#shell-profile')).to_be_hidden()
            f=classic(page)
            f.locator('#shop>summary').click()
            f.locator('#md').click()
            mode=f.locator('#md').inner_text()
            assert mode!='Режим: Классика'
            page.locator('[data-shell-close=shell-classic]').click()
            expect(page.locator('#shell-classic-frame[src]')).to_have_count(0)
        with launcher(project,port,True) as origin:
            page.goto(origin)
            expect(page.locator('#bundle-load-notice')).to_be_hidden()
            assert page.locator('head script[type=module]').get_attribute('src').startswith('/_snake-ui/')
            expect(page.locator('#shell-player')).to_have_text('PinnedProofAccount')
            p=profile(page)
            expect(p.locator('#balance')).to_have_text('Игровые монеты: 40')
            expect(p.locator('#equipped')).to_have_text('Текущий облик: Мята')
            page.locator('[data-shell-close=shell-profile]').click()
            expect(page.locator('#shell-profile')).to_be_hidden()
            f=classic(page)
            f.locator('#shop>summary').click()
            expect(f.locator('#md')).to_have_text(mode)
            f.locator('#shop>summary').click()
            f.locator('#go').click()
            expect(f.locator('#ov')).to_be_hidden()
            f.locator('#ps').click()
            expect(f.locator('#t')).to_have_text('Пауза')
            page.locator('[data-shell-close=shell-classic]').click()
            expect(page.locator('#shell-classic-frame[src]')).to_have_count(0)
            page.locator('#submit').click()
            expect(page.locator('#status')).to_have_text('В сети')
        ctx.close()
        assert resources==[]
        return {'engine':browser.version,'width':width,'sameOrigin':True,'walletAndSkinAfterRestart':True,
                'classicModePermanence':True,'classicPauseAndUnload':True,'returnedToOnlineLobby':True}

with sync_playwright() as pw:
    results=[]
    for kind,width in [('chromium',390),('webkit',768)]:
        config={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
        with getattr(pw,kind).launch(**config) as browser:
            results.append(check(browser,width))
    print(json.dumps(results))
