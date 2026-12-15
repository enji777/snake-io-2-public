"""Loopback: the leaderboard keeps all five columns readable at mobile widths."""
import json
import os
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright


def check(browser,origin,width):
    viewport={'width':width,'height':750}
    with browser.new_context(viewport=viewport,is_mobile=width<500,has_touch=width<500) as context:
        page=context.new_page()
        page.route('**/api/account/leaderboard?*',lambda route:route.fulfill(json={'rows':[
            {'place':1,'name':'ОченьдлинныйНик1','wins':12345,'best':98765,'matches':231456},
            {'place':20,'name':'Другой игрок','wins':10,'best':51,'matches':100},
        ]}))
        page.goto(origin+'/leaderboard',wait_until='domcontentloaded')
        table=page.locator('table')
        matches=table.get_by_role('columnheader',name='Матчи')
        expect(matches).to_be_visible(timeout=1400)
        expect(table.get_by_role('cell',name='231456',exact=True)).to_be_visible()
        expect(table.get_by_role('cell',name='ОченьдлинныйНик1',exact=True)).to_be_visible()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        assert table.evaluate("""table=>[...table.rows].every(row=>{
          const cells=[...row.cells];const box=table.getBoundingClientRect();
          return cells.length===5&&cells.every(cell=>{
            const r=cell.getBoundingClientRect();
            const contents=document.createRange();contents.selectNodeContents(cell);
            const text=contents.getBoundingClientRect();
            return r.width>0&&r.left>=box.left-1&&r.right<=box.right+1&&
              text.left>=r.left-1&&text.right<=r.right+1;
          });
        })"""), 'columns or text overflowed at '+str(width)
        assert page.locator('#period button').first.bounding_box()['height']>=44
        return {'engine':browser.version,'width':width,'allColumnsVisible':True,'noHorizontalOverflow':True}


if __name__=='__main__':
    root=Path(__file__).resolve().parents[2]
    fixture="""import {makeUnifiedServer} from './server.mjs';
      const s=makeUnifiedServer({dbPath:process.argv[1]});
      s.listen(0,'127.0.0.1',()=>console.log(s.address().port));"""
    with TemporaryDirectory() as work,sync_playwright() as pw:
        proc=subprocess.Popen(['node','--input-type=module','-e',fixture,str(Path(work)/'test.sqlite')],cwd=root,text=True,stdout=subprocess.PIPE)
        try:
            origin='http://127.0.0.1:'+str(int(proc.stdout.readline()))
            rows=[]
            for engine in os.getenv('QA_ENGINES','chromium,webkit').split(','):
                executable=os.environ.get(engine.upper())
                config={'executable_path':executable} if executable else {}
                with getattr(pw,engine).launch(**config) as browser:
                    rows.extend(check(browser,origin,width) for width in (320,390,1280))
            print(json.dumps(rows,ensure_ascii=False),flush=True)
        finally:
            proc.terminate();proc.wait(timeout=5)
