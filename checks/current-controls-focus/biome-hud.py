"""Loopback: the biomes have distinct, readable match chrome without layout overflow."""
import json
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from run import actor, app, join


READ = """() => {
 const style=s=>getComputedStyle(document.querySelector(s));
 return {top:style('#game .game-top').backgroundImage,foot:style('#game .foot').backgroundImage,
  tag:style('#arena-name').backgroundColor,boost:style('#boost').backgroundColor,
  fg:style('#boost').color,width:innerWidth,scroll:document.documentElement.scrollWidth,
  share:document.querySelector('#share').getBoundingClientRect().height,
  leave:document.querySelector('#leave').getBoundingClientRect().height};
}"""


def shot(browser, origin, width, arena):
    with actor(browser, origin, width) as (page, _):
        page.locator('#play-arena').select_option(arena)
        join(page,'Hud_'+arena,mode='sandbox')
        expect(page.locator('#game')).to_have_attribute('data-arena',arena)
        expect(page.locator('#arena-name')).to_have_text('Лёд' if arena=='ice' else 'Ночной биом')
        colors=page.evaluate(READ)
        assert colors['scroll']<=colors['width']+1
        assert colors['share']>=44 and colors['leave']>=44
        assert colors['top'].startswith('linear-gradient(') and colors['foot'].startswith('linear-gradient(')
        assert colors['tag']!='rgba(0, 0, 0, 0)'
        if os.getenv('QA_OUT'):
            page.locator('#game').screenshot(path=Path(os.environ['QA_OUT'])/f'{browser.browser_type.name}-{width}-{arena}.png')
        colors.update(engine=browser.version,arena=arena)
        return colors


if __name__=='__main__':
    with sync_playwright() as pw,app() as origin:
        rows=[]
        for kind,name,widths in [('chromium','CHROMIUM',[320,1280]),('webkit','QA_WEBKIT',[390])]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            opts={'executable_path':os.environ[name]} if os.getenv(name) else {}
            with getattr(pw,kind).launch(**opts) as browser:
                for width in widths:
                    night,ice=(shot(browser,origin,width,arena) for arena in ['night','ice'])
                    for key in ['top','foot','tag','boost']:
                        assert night[key]!=ice[key],(kind,width,key,night[key])
                    rows.extend([night,ice])
        print(json.dumps(rows,ensure_ascii=False),flush=True)
