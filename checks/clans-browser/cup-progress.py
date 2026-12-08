"""Actual Chromium bracket progress through a real cup match and abrupt restart."""
from contextlib import ExitStack
import json
import os
from pathlib import Path
import re
import runpy
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from run import HERE, check_width, profile, wallet

_play=runpy.run_path(str(HERE/"cup-play.py"))
app,start,inspect_receipt,signed,NAMES=(
    _play[key] for key in ("app","start","inspect_receipt","signed","NAMES"))
PROGRESS="/clan-cup/progress"
ROWS=("#clan-cup-semi-1","#clan-cup-semi-2","#clan-cup-final")
CHAMP="#clan-cup-champion"
CUP="#clan-cup"
SPECTATOR=NAMES[2]


def inspect(browser,origin,width,first):
    with ExitStack() as stack:
        a=signed(stack,browser,origin,SPECTATOR,width,register=False)
        methods=[]
        a.page.on("request",lambda r:methods.append(r.method)
                  if urlsplit(r.url).path==PROGRESS else None)
        money=wallet(a.page,origin)
        a.home()
        a.refresh()
        me=a.page.request.get(origin+"/api/account/me")
        assert me.ok
        account=me.json()["id"]
        response=a.page.request.get(origin+PROGRESS,headers={"X-Snake-Account-Id":str(account)})
        assert response.ok,(response.status,response.text())
        assert response.headers.get("cache-control")=="no-store"
        assert response.json()=={"accountId":account,"rounds":[
            {"game":1,"teams":["CUP1","CUP4"],"state":first,"winnerTag":None},
            {"game":2,"teams":["CUP2","CUP3"],"state":"awaiting","winnerTag":None},
            {"game":3,"teams":[None,None],"state":"awaiting","winnerTag":None},
        ]},response.text()
        expect(a.loc(ROWS[0])).to_contain_text(re.compile(
            r"(идёт|идет|играется|в процессе)" if first=="running" else r"(прерван|не засчитан)",re.I))
        for tag in ("CUP1","CUP4"):
            expect(a.loc(ROWS[0])).to_contain_text(tag)
        for tag in ("CUP2","CUP3"):
            expect(a.loc(ROWS[1])).to_contain_text(tag)
        expect(a.loc(ROWS[2])).to_contain_text(re.compile(r"победители полуфиналов",re.I))
        for tag in ("CUP1","CUP2","CUP3","CUP4"):
            expect(a.loc(ROWS[2])).not_to_contain_text(tag)
        expect(a.loc(CHAMP)).to_be_hidden()
        assert methods and set(methods)=={"GET"} and not a.posts and not a.launches
        assert wallet(a.page,origin)==money
        if width==320:
            check_width(a.loc(CUP))
        return money


if __name__=="__main__":
    with TemporaryDirectory(prefix="snake-cup-progress-browser-") as directory,sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ["CHROMIUM"],
                                   args=["--no-proxy-server","--disable-dev-shm-usage"])
        temp=Path(directory)
        with app(temp/"ordinary.sqlite",enabled=False) as (origin,_):
            with profile(browser,origin) as (page,_,_):
                page.goto(origin+"/",wait_until="domcontentloaded")
                assert page.locator(CUP+"[data-clan-cup-play]").count()==0
                assert page.request.get(origin+PROGRESS).status==404
        db=temp/"progress.sqlite"
        with app(db) as (origin,crash):
            running=[]
            def inspect_and_crash():
                for width in (320,1280):
                    running.append(inspect(browser,origin,width,"running"))
                crash()
            match,challenge,_,balances=start(browser,origin,inspect_and_crash)
        assert running==[balances[SPECTATOR]]*2
        with app(db) as (origin,_):
            for width in (320,1280):
                assert inspect(browser,origin,width,"aborted")==balances[SPECTATOR]
        inspect_receipt(db,match,challenge)
        print(json.dumps({"chromium":browser.version,"widths":[320,1280],
                          "activeThenAbortedSeenBySignedSpectator":True,
                          "noFinalistOrChampionFromTechnicalAbort":True,
                          "progressReadsOnlyNoWalletOrOrdinaryHistoryChange":True,
                          "naturalWinnerExercised":False,"hostingTouched":False}))
        browser.close()
