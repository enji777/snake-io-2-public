"""Loopback browser coverage of server phase metadata and catalogue filters."""
import json
import os

from playwright.sync_api import expect, sync_playwright
from run import actor, app

NAMES={'ABCDEF':'Отсчёт', 'BCDEFG':'Игра', 'CDEFGH':'Сохранение', 'DEFGHJ':'Старый сервер'}

def check(browser,origin,width):
    with actor(browser,origin,width) as (page,mutations):
        rows=[dict(code=code,name=name,host='StageFixture',mode='timed',arena='ice',
                   locked=False,players=2,capacity=8,phase='busy',canQueueNext=code!='ABCDEF')
              for code,name in NAMES.items()]
        for row,stage in zip(rows,['starting','playing','finishing',None]):
            if stage:row['roundStage']=stage
        requests=[]
        def catalog(route):
            assert route.request.method=='GET'
            requests.append(1)
            route.fulfill(status=200,json={'rooms':rows})
        page.route(origin+'/rooms',catalog)
        page.locator('#room-directory summary').press('Enter')
        cards={c:page.locator(f'[data-room-code="{c}"]') for c in NAMES}
        expect(cards['ABCDEF']).to_contain_text('Раунд запускается')
        expect(cards['CDEFGH']).to_contain_text('Сохраняется итог')
        expect(cards['BCDEFG']).to_contain_text('Идёт раунд')
        assert all(card.is_visible() for card in cards.values())
        page.locator('#room-filter-summary').press('Enter')
        select=page.locator('#room-filter-access')
        select.select_option('busy')
        expect(cards['ABCDEF']).to_be_hidden()
        expect(cards['CDEFGH']).to_be_hidden()
        expect(cards['BCDEFG']).to_be_visible()
        expect(cards['DEFGHJ']).to_be_visible()
        expect(page.locator('#room-filter-status')).to_have_text('По фильтру: 2 из 4.')
        select.select_option('next')
        expect(cards['CDEFGH']).to_be_visible()
        expect(cards['CDEFGH']).to_contain_text('На следующий раунд')
        select.select_option('all')
        assert all(card.is_visible() for card in cards.values())
        assert len(requests)==1 and mutations==[]
        return dict(engine=browser.version,width=width,separatePhases=True,legacyBusy=True,nextQueue=True,noAdmission=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        results=[]
        for kind,name in [('chromium','CHROMIUM'),('webkit','QA_WEBKIT')]:
            with getattr(pw,kind).launch(executable_path=os.environ[name]) as browser,app() as origin:
                for width in [320,1280]:results.append(check(browser,origin,width))
        print(json.dumps(results))
