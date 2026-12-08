"""Actual Chromium 4-clan cup registration and persistent bracket on test SQLite."""
from contextlib import ExitStack, contextmanager
import json
import os
from pathlib import Path
import re
import select
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from run import HERE, auth, check_width, native, profile, wallet
from scrimmage import create_clan, invite_clan


PATH = "/clan-cup"
STATUS = PATH + "/status"
REGISTER = PATH + "/register"
PANEL = "#clan-cup"
TITLE = PANEL + "-title"
COUNT = PANEL + "-count"
FORM = PANEL + "-register"
TEAMMATE = PANEL + "-teammate"
SUBMIT = PANEL + "-submit"
REGISTRATION = PANEL + "-registration"
BRACKET = PANEL + "-bracket"
SEMIS = (PANEL + "-semi-1", PANEL + "-semi-2")
FINAL = PANEL + "-final"
REFRESH = PANEL + "-refresh"
TEAMS = tuple((f"CUP{i}","Клан Кубка "+symbol,f"CupCaptain{i}QA",f"CupPlayer{i}QA")
              for i,symbol in enumerate(("А","Б","В","Г"),1))
NAMES = tuple(nick for _,_,captain,member in TEAMS for nick in (captain,member))


@contextmanager
def app(db, enabled=True):
    proc = subprocess.Popen(
        ["node", str(HERE / "cup-registration-fixture.mjs"), str(db),
         "enabled" if enabled else "disabled"],
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
    )
    try:
        assert select.select([proc.stdout], [], [], 10)[0], "local cup server did not start"
        origin = json.loads(proc.stdout.readline())["origin"]
        assert re.fullmatch(r"http://127\.0\.0\.1:[1-9][0-9]{0,4}", origin)
        yield origin
    finally:
        if proc.poll() is None:
            proc.terminate()
        try:
            _, err = proc.communicate(timeout=8)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.communicate()
            raise
        assert proc.returncode == 0, (proc.returncode, err)


class Actor:
    def __init__(self, state, origin, name, touch):
        self.page, self.ui, self.clan_posts = state
        self.origin, self.name, self.touch = origin, name, touch
        self.posts, self.launches = [], []
        self.page.on("request", self.request)

    def request(self, req):
        path = urlsplit(req.url).path
        if req.method == "POST" and path.startswith(PATH):
            self.posts.append((path, req.post_data_json))
        if path in ("/room", "/ranked/enqueue", "/ranked/ready", "/ranked/live", "/clan-play/ready", "/clan-play/live"):
            if req.method == "POST" or path.endswith("/live"):
                self.launches.append(path)

    def loc(self, selector):
        return self.ui.locator(selector)

    def press(self, selector):
        self.page.bring_to_front()
        native(self.loc(selector), self.touch)

    def home(self):
        self.page.bring_to_front()
        self.page.goto(self.origin + "/",wait_until="domcontentloaded")
        self.ui = self.page
        expect(self.loc("#shell-player")).to_have_text(self.name)
        expect(self.loc(PANEL)).to_be_visible()

    def refresh(self):
        self.page.bring_to_front()
        expect(self.loc(REFRESH)).to_be_enabled()
        with self.page.expect_response(lambda r:r.request.method == "GET" and urlsplit(r.url).path == STATUS) as hit:
            self.press(REFRESH)
        assert hit.value.ok, (hit.value.status, hit.value.text())
        return hit.value.json()

    def register(self, teammate):
        option = self.loc(TEAMMATE).locator("option").filter(has_text=teammate)
        expect(option).to_have_count(1)
        value = option.get_attribute("value")
        assert value
        self.loc(TEAMMATE).select_option(value=value)
        assert not self.posts
        with self.page.expect_response(lambda r:r.request.method == "POST" and urlsplit(r.url).path == REGISTER) as hit:
            self.press(SUBMIT)
        assert hit.value.ok, (hit.value.status, hit.value.text())
        assert hit.value.request.headers.get("x-snake-account-id")
        assert self.posts == [(REGISTER,{"teammate":teammate})]
        return hit.value.json()


def signed(stack, browser, origin, name, width, register=True):
    touch = width == 320
    a = Actor(stack.enter_context(profile(browser, origin, width, touch)), origin, name, touch)
    auth(a.page, a.ui, name, touch=touch, register=register)
    return a


def count(a, expected):
    expect(a.loc(COUNT)).to_contain_text(re.compile(rf"{expected}\s*(из|/)\s*4"))


def semis(a):
    expect(a.loc(BRACKET)).to_be_visible()
    rows = []
    for selector in SEMIS:
        row = a.loc(selector)
        expect(row).to_be_visible()
        label = row.inner_text()
        tags = tuple(tag for tag,_,_,_ in TEAMS if tag in label)
        assert len(tags) == 2, label
        rows.append(tags)
    final = a.loc(FINAL)
    expect(final).to_be_visible()
    final_label = final.inner_text()
    assert "победители полуфиналов" in final_label.lower(), final_label
    assert not any(tag in final_label for tag,_,_,_ in TEAMS), final_label
    assert {t for row in rows for t in row} == {tag for tag,_,_,_ in TEAMS}
    if a.touch:
        check_width(a.loc(BRACKET))
    assert tuple(rows) == (("CUP1","CUP4"),("CUP2","CUP3")), rows
    return tuple(rows), final_label


def verify_enabled(browser, origin):
    with ExitStack() as stack:
        actors = {name:signed(stack,browser,origin,name,320 if i == 0 else 1280)
                  for i,name in enumerate(NAMES)}
        balances = {name:wallet(a.page,origin) for name,a in actors.items()}
        for tag,title,cap,member in TEAMS:
            a,b = actors[cap], actors[member]
            create_clan(a.page,a.ui,title,tag,touch=a.touch)
            invite_clan(a.page,a.ui,b.page,b.ui,member,touch=a.touch)
        for a in actors.values():
            a.home()
        with profile(browser,origin) as (page,_,_):
            page.goto(origin + "/",wait_until="domcontentloaded")
            expect(page.locator(PANEL)).to_be_hidden()
            expect(page.locator(FORM)).to_be_hidden()
            guest = page.request.get(origin + STATUS)
            assert guest.status == 401, (guest.status,guest.text())
            guest_submit = page.request.post(origin + REGISTER, headers={"Origin":origin},
                                               data={"teammate":NAMES[1]})
            assert guest_submit.status == 401, (guest_submit.status,guest_submit.text())
        for _,_,cap,member in TEAMS:
            a,b = actors[cap],actors[member]
            expect(a.loc(TITLE)).to_have_text("Клановый кубок")
            a.refresh()
            count(a,0)
            member_view = b.refresh()
            assert member_view["state"] == "registration" and member_view["registered"] == 0
            assert member_view["canRegister"] is False
            expect(b.loc(FORM)).to_be_hidden()
            assert not a.posts and not b.posts
        first_member = actors[NAMES[1]]
        mine = first_member.refresh()
        member_submit = first_member.page.request.post(origin + REGISTER,
                    headers={"Origin":origin,"X-Snake-Account-Id":str(mine["accountId"])},
                    data={"teammate":NAMES[0]})
        assert member_submit.status == 403 and member_submit.json()["error"] == "clan_owner_required"
        assert first_member.refresh()["registered"] == 0
        for i,(tag,_,cap,member) in enumerate(TEAMS,1):
            a = actors[cap]
            a.refresh()
            count(a,i-1)
            expect(a.loc(FORM)).to_be_visible()
            result = a.register(member)
            assert result["registered"] == i and result["myEntry"] == {"tag":tag,"captain":cap,"teammate":member}
            count(a,i)
            expect(a.loc(REGISTRATION)).to_be_visible()
            if i < 4:
                expect(a.loc(BRACKET)).to_be_hidden()
        boards = []
        wire_bracket = [
            {"round":"semifinal","slot":1,"teams":["CUP1","CUP4"]},
            {"round":"semifinal","slot":2,"teams":["CUP2","CUP3"]},
            {"round":"final","slot":1,"teams":[None,None]},
        ]
        for name,a in actors.items():
            view = a.refresh()
            assert view["state"] == "bracket" and view["bracket"] == wire_bracket
            assert view["registered"] == view["capacity"] == 4 and view["canRegister"] is False
            count(a,4)
            assert not a.launches
            assert len(a.posts) == int("Captain" in name)
            assert wallet(a.page,origin) == balances[name]
            boards.append(semis(a))
        assert all(board == boards[0] for board in boards)
        return boards[0], wire_bracket, balances


def verify_restarted(browser, origin, board, wire_bracket, balances):
    for i,name in enumerate(NAMES):
        with ExitStack() as stack:
            a = signed(stack,browser,origin,name,320 if i == 0 else 1280,register=False)
            a.home()
            view = a.refresh()
            assert view["state"] == "bracket" and view["bracket"] == wire_bracket
            count(a,4)
            assert semis(a) == board
            expect(a.loc(FORM)).to_be_hidden()
            assert not a.posts and not a.launches
            assert wallet(a.page,origin) == balances[name]


def verify_disabled(browser, origin):
    with profile(browser,origin) as (page,_,_):
        page.goto(origin + "/",wait_until="domcontentloaded")
        expect(page.locator(PANEL)).to_have_count(0)
        assert page.request.get(origin + STATUS).status == 404


if __name__ == "__main__":
    with TemporaryDirectory(prefix="snake-clan-cup-browser-") as directory, sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ["CHROMIUM"],
                                     args=["--no-proxy-server","--disable-dev-shm-usage"])
        temp = Path(directory)
        with app(temp/"disabled.sqlite",enabled=False) as origin:
            verify_disabled(browser, origin)
        db = temp/"clan-cup.sqlite"
        with app(db) as origin:
            board, wire_bracket, balances = verify_enabled(browser, origin)
        with app(db) as origin:
            verify_restarted(browser, origin, board, wire_bracket, balances)
        print(json.dumps({"chromium":browser.version,"widths":[320,1280],"clans":4,"realSqliteAccounts":8,
                          "fourExplicitCaptainRegistrations":True,"memberAndGuestCannotRegisterUiAndApi":True,
                          "sameTwoSemisAndPendingFinalAfterRestart":True,"noMatchLaunchWalletOrOrdinaryHistoryChange":True,
                          "hostingTouched":False}))
        browser.close()
