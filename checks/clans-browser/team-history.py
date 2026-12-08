"""Actual loopback Chromium proof for clan 2x2 history after an ungraceful exit."""
from contextlib import ExitStack, contextmanager
import json
import os
from pathlib import Path
import re
import runpy
import select
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from run import HERE, auth, native, profile, wallet
from scrimmage import LEFT, RIGHT


_play = runpy.run_path(str(HERE / "team-play.py"))
Seat = _play["Seat"]
prepare_challenge = _play["prepare_challenge"]
ROOT = _play["ROOT"]
HISTORY = ROOT + "history"
DETAIL = "#clan-team-history"
TITLE = DETAIL + "-title"
SCORE = DETAIL + "-score"
DATE = DETAIL + "-date"
READY = _play["READY"]
ABORTED_LABEL = "Матч прерван, результат не засчитан"
OUTSIDER = "HistoryOutsiderQA"
NAMES = (LEFT[0], RIGHT[0], LEFT[1], RIGHT[1])


@contextmanager
def app(db, mode="enabled"):
    proc = subprocess.Popen(
        ["node", str(HERE / "team-history-fixture.mjs"), str(db),
         mode],
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
    )
    killed = False
    def crash():
        nonlocal killed
        assert proc.poll() is None
        proc.kill()  # No opportunity for any process shutdown/settlement callback.
        killed = True
        assert proc.wait(timeout=5) == -9
    try:
        assert select.select([proc.stdout], [], [], 12)[0], "local team server did not start"
        origin = json.loads(proc.stdout.readline())["origin"]
        assert re.fullmatch(r"http://127\.0\.0\.1:[1-9][0-9]{0,4}", origin)
        yield origin, crash
    finally:
        if proc.poll() is None:
            proc.terminate()
        try:
            _, err = proc.communicate(timeout=8)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.communicate()
            raise
        assert proc.returncode == (-9 if killed else 0), (proc.returncode, err)


def start_and_crash(browser, origin, crash):
    with ExitStack() as stack:
        seats = []
        balances = {}
        for name in (*NAMES, OUTSIDER):
            touch = name == NAMES[0]
            state = stack.enter_context(profile(browser, origin, 320 if touch else 1280, touch))
            a = Seat(state, origin, name, touch)
            auth(a.page, a.profile, name, touch=touch)
            balances[name] = wallet(a.page, origin)
            if name != OUTSIDER:
                seats.append(a)
        challenge = prepare_challenge(seats)
        for a in seats:
            a.home()
        for a in seats:
            a.ready()
        active = [a.wire("active") for a in seats]
        match = active[0]["matchId"]
        assert all(w["matchId"] == match and w["challengeId"] == challenge for w in active)
        assert all(w["snapshot"]["activeTicksLeft"] > 0 for w in active)
        pre_abort = seats[0].page.request.get(origin + HISTORY)
        assert pre_abort.ok and pre_abort.json()["match"] is None, (pre_abort.status, pre_abort.text())
        assert all([path for path, _ in a.posts] == [ROOT + "ready"] and not a.other for a in seats)
        assert {a.name: wallet(a.page, origin) for a in seats} == {n:balances[n] for n in NAMES}
        crash()
        return match, challenge, balances


def check_blocked_replay(state, match, challenge):
    assert state["state"] in ("no_match", "blocked", "aborted") and not state.get("myReady"), state
    if state["state"] == "aborted":
        assert state["matchId"] == match and state["challengeId"] == challenge
    else:
        assert not state.get("matchId"), state


def inspect_closed(browser, origin, match, challenge, balances):
    seen = []
    for name in (*NAMES, OUTSIDER):
        touch = name == NAMES[0]
        with profile(browser, origin, 320 if touch else 1280, touch) as state:
            a = Seat(state, origin, name, touch)
            main_requests = []
            a.page.on("request", lambda r: main_requests.append((r.method, urlsplit(r.url).path)))
            auth(a.page, a.profile, name, touch=touch, register=False)
            a.page.bring_to_front()
            a.page.goto(origin + "/", wait_until="domcontentloaded")
            expect(a.loc("#shell-player")).to_have_text(name)
            expect(a.loc(DETAIL)).to_be_visible()
            assert ("GET", HISTORY) not in main_requests
            with a.page.expect_response(lambda r:r.request.method == "GET" and urlsplit(r.url).path == HISTORY) as hit:
                native(a.loc(DETAIL + " > summary"), touch)
            assert hit.value.ok, (hit.value.status, hit.value.text())
            history = hit.value.json()
            assert type(history["accountId"]) is int and history["accountId"] > 0
            entry = history["match"]
            if name == OUTSIDER:
                assert entry is None
                expect(a.loc(TITLE)).not_to_contain_text(ABORTED_LABEL)
            else:
                assert entry is not None, (name, history)
                assert entry["matchId"] == match and entry["challengeId"] == challenge
                assert set(entry) == {"state","challengeId","matchId","team","playedAt","result"}
                assert entry["state"] == "aborted" and entry["result"] is None
                assert entry["team"] in ("amber","mint") and type(entry["playedAt"]) is int
                expect(a.loc(TITLE)).to_have_text(ABORTED_LABEL)
                expect(a.loc(SCORE)).to_be_hidden()
                expect(a.loc(DATE)).to_be_visible()
                expect(a.loc(DATE)).to_contain_text(re.compile(r".+ UTC$"))
                if touch:
                    assert a.page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")
                seen.append(entry)
            expect(a.loc(READY)).to_be_hidden()
            status = a.status()
            check_blocked_replay(status, match, challenge)
            assert [r for r in main_requests if r[0] == "POST" and r[1].startswith(ROOT)] == []
            assert not a.live and not a.other
            if name == NAMES[0]:
                replay = a.page.request.post(origin + ROOT + "ready", data={"challengeId":challenge},
                                             headers={"Origin":origin,"X-Snake-Account-Id":str(history["accountId"])})
                assert replay.status in (403,404,409) or replay.ok, (replay.status, replay.text())
                if replay.ok:
                    check_blocked_replay(replay.json(), match, challenge)
                check_blocked_replay(a.status(), match, challenge)
            assert wallet(a.page, origin) == balances[name]
    return seen


if __name__ == "__main__":
    with TemporaryDirectory(prefix="snake-clan-history-browser-") as directory, sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ["CHROMIUM"],
                                     args=["--no-proxy-server", "--disable-dev-shm-usage"])
        db = Path(directory) / "clans.sqlite"
        with app(db, mode="disabled") as (origin, _):
            p = browser.new_page()
            p.goto(origin + "/", wait_until="domcontentloaded")
            assert p.locator(DETAIL).count() == 0
            assert p.request.get(origin + HISTORY).status == 404
            p.close()
        with app(db) as (origin, crash):
            match, challenge, balances = start_and_crash(browser, origin, crash)
        with app(db) as (origin, _):
            p = browser.new_page()
            p.goto(origin + "/", wait_until="domcontentloaded")
            expect(p.locator(DETAIL)).to_be_hidden()
            anon = p.request.get(origin + HISTORY)
            assert anon.ok and anon.json() == {"accountId":None,"match":None}
            p.close()
            seen = inspect_closed(browser, origin, match, challenge, balances)
        with app(Path(directory)/"play-only.sqlite", mode="play-only") as (origin, _):
            p = browser.new_page()
            p.goto(origin + "/", wait_until="domcontentloaded")
            assert p.locator("#clan-team-play").count() == 1
            expect(p.locator(DETAIL)).to_be_hidden()
            assert p.request.get(origin + HISTORY).status == 404
            p.close()
        assert len(seen) == 4 and len({row["playedAt"] for row in seen}) == 1
        assert len([row for row in seen if row["team"] == "amber"]) == 2
        print(json.dumps({"chromium":browser.version,"widths":[320,1280],"participants":4,
                          "activeProcessKilledAndRestarted":True,
                          "technicalAbortSameMatchAndChallengeNoWinner":True,
                          "noChallengeReplayUiAndAuthenticatedApi":True,"guestAndUnrelatedAccountNoHistory":True,
                          "featureOffWithClanPlayKeepsHistoryHidden":True,
                          "noWalletOrOrdinaryHistoryChange":True,"hostTouched":False}))
        browser.close()
