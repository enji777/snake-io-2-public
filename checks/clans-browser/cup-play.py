"""Real Chromium verifies cup launch requires four new, explicitly scoped READYs."""
from contextlib import ExitStack, contextmanager
import json
import os
from pathlib import Path
import re
import runpy
import select
import sqlite3
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from run import HERE, profile, wallet
from scrimmage import create_clan, invite_clan


_cup=runpy.run_path(str(HERE/"cup-consent.py"))
_team=runpy.run_path(str(HERE/"team-play.py"))
NAMES,TEAMS,CAPTAINS,MEMBERS=(_cup[s] for s in ("NAMES","TEAMS","CAPTAINS","MEMBERS"))
signed,prepare_challenge,approve,read_consent,semis=(
    _cup[s] for s in ("signed","prepare_challenge","approve","read","semis"))
ROOT,PANEL,READY,READY_COUNT,CANVAS,OBSERVER=(
    _team[s] for s in ("ROOT","PANEL","READY","READY_COUNT","CANVAS","OBSERVER"))
TITLE=PANEL+"-title"
REFRESH=PANEL+"-refresh"
CUP_LABEL="Я готов к матчу кубка"
GAME=1


@contextmanager
def app(db,enabled=True):
    proc=subprocess.Popen(
        ["node",str(HERE/"cup-play-fixture.mjs"),str(db),"enabled" if enabled else "disabled"],
        stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,
    )
    killed=False
    def crash():
        nonlocal killed
        assert proc.poll() is None
        proc.kill() # No graceful settlement: next process must recover the same durable game.
        killed=True
        assert proc.wait(timeout=5)==-9
    try:
        assert select.select([proc.stdout],[],[],10)[0], "local cup play fixture did not start"
        origin=json.loads(proc.stdout.readline())["origin"]
        assert re.fullmatch(r"http://127\.0\.0\.1:[1-9][0-9]{0,4}",origin)
        yield origin,crash
    finally:
        if proc.poll() is None:
            proc.terminate()
        try:
            _,err=proc.communicate(timeout=8)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.communicate()
            raise
        assert proc.returncode==(-9 if killed else 0),(proc.returncode,err)


def status(a):
    r=a.page.request.get(a.origin+ROOT+"status")
    assert r.ok,(r.status,r.text())
    return r.json()


def ready(a,challenge,*,cup_game=None):
    body={"challengeId":challenge}
    if cup_game is not None:
        body["cupGame"]=cup_game
    with a.page.expect_response(lambda r:r.request.method=="POST" and urlsplit(r.url).path==ROOT+"ready") as hit:
        a.press(READY)
    response=hit.value
    assert response.ok,(response.status,response.text())
    assert response.request.headers.get("x-snake-account-id")
    assert response.request.post_data_json==body
    return response.json()


def await_view(a,count,*,cup_game=None,can_act=True):
    a.page.bring_to_front()
    label=CUP_LABEL if cup_game is not None else "Я готов"
    if can_act:
        # Force a current status read in already-open tabs without a readiness write.
        a.press(REFRESH)
        expect(a.loc(READY)).to_have_text(label)
        expect(a.loc(READY)).to_be_visible()
    expect(a.loc(READY_COUNT)).to_contain_text(re.compile(rf"{count}\s*/\s*4"))
    if cup_game is not None:
        expect(a.loc(TITLE)).to_have_text("Матч кубка · Полуфинал 1")
    expect(a.loc(CANVAS)).to_be_hidden()


def assert_waiting(actors,challenge,count,*,cup_game=None):
    for actor in actors:
        state=status(actor)
        assert state["state"]=="ready_check" and state["challengeId"]==challenge,state
        assert state["readyCount"]==count and state["readyTotal"]==4,state
        assert state.get("cupGame")==cup_game and not state.get("matchId"),state
        assert not any(path.endswith("/live") for path in actor.launches)
        expect(actor.loc(CANVAS)).to_be_hidden()
        assert actor.page.evaluate("clanPlayWitness.events.every(e=>!e.value.snapshot)")


def active(a):
    a.page.bring_to_front()
    return a.page.wait_for_function(
        """() => clanPlayWitness.events.find(e=>e.value.snapshot?.phase==='active')?.value""",
        timeout=14000).json_value()


def account_id(a):
    account=a.page.request.get(a.origin+"/api/account/me")
    assert account.ok
    return account.json()["id"]


def start(browser,origin,crash):
    with ExitStack() as stack:
        everyone={name:signed(stack,browser,origin,name,320 if i==0 else 1280)
                  for i,name in enumerate(NAMES)}
        balances={name:wallet(a.page,origin) for name,a in everyone.items()}
        for tag,title,cap,member in TEAMS:
            a,b=everyone[cap],everyone[member]
            create_clan(a.page,a.ui,title,tag,touch=a.touch)
            invite_clan(a.page,a.ui,b.page,b.ui,member,touch=a.touch)
        for tag,_,cap,member in TEAMS:
            a=everyone[cap]
            a.home()
            a.refresh()
            assert a.register(member)["myEntry"]["tag"]==tag
        a,b=(everyone[name] for name in CAPTAINS)
        c,d=(everyone[name] for name in MEMBERS)
        seats=(a,b,c,d)
        a.refresh()
        bracket=semis(a)
        challenge=prepare_challenge(a,b)
        for actor in seats:
            actor.page.add_init_script(OBSERVER)
            actor.home()
        assert_waiting(seats,challenge,0)
        for i,actor in enumerate(seats[:3],1):
            await_view(actor,i-1)
            assert ready(actor,challenge)["readyCount"]==i
            assert_waiting(seats,challenge,i)

        assert approve(a,challenge)["status"]=="one"
        assert_waiting(seats,challenge,3)
        b.refresh()
        assert approve(b,challenge)["status"]=="both"
        assert read_consent(a)["status"]=="both"
        assert_waiting(seats,challenge,0,cup_game=GAME)
        for actor in seats:
            await_view(actor,0,cup_game=GAME)

        # Simulates the normal authenticated fourth click from an older friendly view.
        stale=d.page.request.post(origin+ROOT+"ready",data={"challengeId":challenge},
                                    headers={"Origin":origin,"X-Snake-Account-Id":str(account_id(d))})
        assert stale.status==409 or stale.ok,(stale.status,stale.text())
        if stale.ok:
            state=stale.json()
            assert state["state"] in ("no_match","ready_check"),state
            if state["state"]=="ready_check":
                assert state["readyCount"]==0 and state.get("cupGame")==GAME,state
        assert_waiting(seats,challenge,0,cup_game=GAME)

        for i,actor in enumerate(seats[:3],1):
            await_view(actor,i-1,cup_game=GAME)
            assert ready(actor,challenge,cup_game=GAME)["readyCount"]==i
            assert_waiting(seats,challenge,i,cup_game=GAME)
        await_view(d,3,cup_game=GAME)
        fourth=ready(d,challenge,cup_game=GAME)
        assert fourth["state"] in ("running","settling") and fourth.get("cupGame")==GAME,fourth
        frames=[active(actor) for actor in seats]
        match=frames[0]["matchId"]
        assert re.fullmatch(r"clan_[a-f0-9]{64}",match)
        assert all(w["matchId"]==match and w["challengeId"]==challenge and w.get("cupGame")==GAME for w in frames)
        assert len({w["seatId"] for w in frames})==4
        assert frames[0]["team"]==frames[2]["team"] and frames[1]["team"]==frames[3]["team"]
        assert frames[0]["team"]!=frames[1]["team"]
        actual_roster={w["seatId"]:w["team"] for w in frames}
        for actor,w in zip(seats,frames):
            expect(actor.loc(CANVAS)).to_be_visible()
            assert w["snapshot"]["mode"]=="clan_scrimmage"
            assert {p["id"]:p["team"] for p in w["snapshot"]["players"]}==actual_roster
            assert not any(path in ("/room","/ranked/enqueue","/ranked/ready","/ranked/live") for path in actor.launches)
        assert {name:wallet(actor.page,origin) for name,actor in everyone.items()}==balances
        crash()
        return match,challenge,bracket,balances


def after_restart(browser,origin,match,challenge,bracket,balances):
    for name in (*CAPTAINS,*MEMBERS):
        with ExitStack() as stack:
            a=signed(stack,browser,origin,name,320 if name==CAPTAINS[0] else 1280,register=False)
            a.home()
            state=status(a)
            assert state["state"]=="aborted" and state["matchId"]==match and state["challengeId"]==challenge,state
            assert state.get("cupGame")==GAME,state
            history=a.page.request.get(origin+ROOT+"history")
            assert history.ok,(history.status,history.text())
            terminal=history.json()["match"]
            assert terminal["state"]=="aborted" and terminal["result"] is None
            assert terminal["matchId"]==match and terminal["challengeId"]==challenge and terminal["cupGame"]==GAME
            expect(a.loc(TITLE)).to_have_text("Матч кубка · Полуфинал 1")
            expect(a.loc(PANEL+"-status")).to_have_text("Матч прерван, результат не засчитан")
            expect(a.loc("#clan-team-cup-after-copy")).to_have_text("Матч прерван. Никто не прошёл дальше по этому результату.")
            jump=a.loc("#clan-team-cup-bracket-jump")
            expect(jump).to_be_visible(timeout=5000)
            jump.focus()
            a.page.keyboard.press("Enter")
            expect(a.loc("#clan-cup-bracket-title")).to_be_focused()
            expect(a.loc(READY)).to_be_hidden()
            expect(a.loc(CANVAS)).to_be_hidden()
            assert semis(a)==bracket
            assert wallet(a.page,origin)==balances[name]
            assert not a.posts and not a.launches


def inspect_receipt(db,match,challenge):
    with sqlite3.connect(f"{db.as_uri()}?mode=ro",uri=True) as conn:
        isolated=os.environ.get("SNAKE_CUP_WITNESS_ISOLATED")=="1"
        binding="clan_cup_attempt_v2" if isolated else "clan_cup_binding_v1"
        receipt="clan_cup_attempt_receipt_v2" if isolated else "clan_cup_advancement_v1"
        scope=" AND a.attempt=b.attempt" if isolated else ""
        rows=conn.execute(f"""
            SELECT b.game,b.challenge_id,m.match_id,m.state,a.cause,a.winner_entry
            FROM {binding} b
            JOIN clan_team_match_v1 m ON m.serial=b.match_serial
            LEFT JOIN {receipt} a ON a.game=b.game{scope}
        """).fetchall()
        assert rows==[(GAME,challenge,match,"aborted","aborted",None)],rows


if __name__=="__main__":
    with TemporaryDirectory(prefix="snake-cup-play-browser-") as directory,sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ["CHROMIUM"],
                                   args=["--no-proxy-server","--disable-dev-shm-usage"])
        db=Path(directory)/"clan-cup-play.sqlite"
        with app(db) as (origin,crash):
            match,challenge,bracket,balances=start(browser,origin,crash)
        with app(db) as (origin,_):
            after_restart(browser,origin,match,challenge,bracket,balances)
        inspect_receipt(db,match,challenge)
        print(json.dumps({"chromium":browser.version,"widths":[320,1280],"clans":4,
                          "oldThreeReadyAndStaleFourthDidNotStartCup":True,"fourNewExplicitCupReadyOnly":True,
                          "sameArenaFourSeats":True,"abortReceiptRecoveredNoWinner":True,
                          "noQuickRankedWalletOrOrdinaryHistoryChange":True,"hostingTouched":False}))
        browser.close()
