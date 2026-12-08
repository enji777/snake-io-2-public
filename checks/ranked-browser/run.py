"""Actual Chromium loopback ranked admission and independent ordinary Quick."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import select
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


HERE = Path(__file__).resolve().parent
RANK = "/ranked/"
MOBILE, DESKTOP, LOW = "RankEligibleMobile", "RankEligibleDesktop", "RankNinePrior"
PASSWORD = "local-synthetic-ranked-account-47"


def line_json(proc):
    assert select.select([proc.stdout], [], [], 8)[0], "no fixture response"
    line = proc.stdout.readline()
    assert line, "fixture closed stdout before response"
    return json.loads(line)


@contextmanager
def app(db, enabled=True):
    proc = subprocess.Popen(
        ["node", str(HERE / "fixture.mjs"), str(db), "enabled" if enabled else "disabled"],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
    )
    try:
        origin = line_json(proc)["origin"]
        assert re.fullmatch(r"http://127\.0\.0\.1:[1-9][0-9]{0,4}", origin)
        def command(value):
            proc.stdin.write(value + "\n")
            proc.stdin.flush()
            return line_json(proc)
        yield origin, command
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
    def __init__(self, browser, origin, width):
        self.origin, self.width, self.touch = origin, width, width == 320
        self.ctx = browser.new_context(
            viewport={"width": width, "height": 844}, has_touch=self.touch,
            is_mobile=self.touch, locale="ru-RU", service_workers="block",
        )
        self.page = self.ctx.new_page()
        self.page.set_default_timeout(7000)
        self.ranked_posts, self.room_posts, self.reads, self.errors, self.offsite = [], [], [], [], []
        self.ctx.route("**/*", self.route)
        self.page.on("request", self.request)
        self.page.on("response", self.response)
        self.page.on("pageerror", lambda e:self.errors.append(str(e)))
        self.page.goto(origin + "/", wait_until="domcontentloaded")
        expect(self.locator("#lobby")).to_be_visible()
        assert self.page.evaluate("innerWidth") == width
    def route(self, route):
        safe = route.request.url.startswith(self.origin + "/")
        if not safe:
            self.offsite.append(urlsplit(route.request.url).path)
        route.continue_() if safe else route.abort()
    def request(self, req):
        path = urlsplit(req.url).path
        if req.method == "POST":
            if path.startswith(RANK):
                self.ranked_posts.append((path, req.post_data_json))
            elif path == "/room":
                self.room_posts.append(req.post_data_json)
    def response(self, reply):
        if reply.request.method == "GET" and urlsplit(reply.url).path == RANK + "status":
            self.reads.append(reply.status)
    def locator(self, selector):
        return self.page.locator(selector)
    def press(self, locator):
        self.page.bring_to_front()
        locator.tap() if self.touch else locator.click()
    def submit(self, path, selector, *, method="POST"):
        with self.page.expect_response(lambda r:r.request.method == method and
                                      urlsplit(r.url).path == path) as receipt:
            self.press(self.locator(selector))
        return receipt.value
    def refresh(self):
        reply = self.submit(RANK + "status", "#ranked-refresh", method="GET")
        assert reply.status == 200
        return reply.json()
    def signed(self, name):
        self.press(self.locator("#ranked-login"))
        frame = self.page.frame_locator("#shell-profile-frame")
        frame.locator("#auth [name=username]").fill(name)
        frame.locator("#auth [name=password]").fill(PASSWORD)
        with self.page.expect_response(lambda r:r.request.method == "POST" and
                                      urlsplit(r.url).path == "/api/account/register") as outcome:
            self.press(frame.locator("#auth [value=register]"))
        assert outcome.value.status == 201
        expect(frame.locator("#nick")).to_have_text(name)
        self.press(self.locator('[data-shell-close="shell-profile"]'))
        expect(self.locator("#shell-player")).to_have_text(name)
    def wallet(self):
        reply = self.page.request.get(self.origin+"/api/account/me")
        assert reply.ok
        value = reply.json()
        return value["balance"],value["recentMatches"]
    def progress(self, count):
        expect(self.locator("#ranked-progress")).to_contain_text(re.compile(rf"{count}\s*/\s*10"))
    def close(self):
        try:
            assert not self.errors and not self.offsite, (self.errors,self.offsite)
        finally:
            self.ctx.close()


@contextmanager
def actors(browser, origin, widths):
    active=[]
    try:
        for width in widths:
            active.append(Actor(browser,origin,width))
        yield active
    finally:
        for actor in reversed(active):
            actor.close()


def assert_fit(actor):
    assert actor.page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")


def join_ranked(actor):
    reply = actor.submit(RANK+"enqueue", "#ranked-enqueue")
    assert reply.ok, reply.status
    assert actor.ranked_posts[-1] == (RANK+"enqueue",{})
    return reply.json()


def ready(actor, expected=None):
    reply = actor.submit(RANK+"ready", "#ranked-ready")
    assert reply.ok, reply.status
    path,args = actor.ranked_posts[-1]
    proposal_id = args["proposalId"]
    assert path==RANK+"ready" and set(args)=={"proposalId"} and re.fullmatch(r"[a-f0-9]{64}",proposal_id)
    if expected is not None:
        assert proposal_id==expected
    return proposal_id


def regular_quick(low, guest, initial_wallet):
    def join(actor):
        reply=actor.submit("/room", "#quick")
        assert reply.status==201
        seat=reply.json()
        assert seat["quick"] is True and not seat["training"] and seat["arena"]=="night"
        assert len(actor.room_posts)==1 and actor.room_posts[0]["mode"]=="quick"
        return seat["room"], seat["id"]
    a=join(low)
    expect(low.locator("#quick-wait")).to_be_visible()
    b=join(guest)
    assert a[0]==b[0] and a[1]!=b[1]
    def finals(actor):
        expect(actor.locator("#round-results li")).to_have_count(2,timeout=14000)
        return [" ".join(x.replace(" (ты)","").split()) for x in actor.locator("#round-results li").all_text_contents()]
    assert finals(low)==finals(guest)
    assert low.wallet()==initial_wallet
    assert not low.ranked_posts and not guest.ranked_posts


def enabled_flow(browser, origin, command):
    with actors(browser,origin,[320,1280,1280,320]) as (mobile,desktop,low,guest):
        for actor in (mobile,desktop,low,guest):
            actor.page.bring_to_front()
            expect(actor.locator("#ranked-lobby")).to_be_visible()
            expect(actor.locator("#ranked-status")).to_contain_text("Войди")
            expect(actor.locator("#ranked-enqueue")).to_be_hidden()
            assert not actor.ranked_posts and not actor.room_posts
        assert_fit(mobile)
        low.signed(LOW)
        low.progress(9)
        assert not low.locator("#ranked-enqueue").is_visible() or low.locator("#ranked-enqueue").is_disabled()
        before_reads=len(low.reads)
        low.refresh()
        low.progress(9)
        assert len(low.reads)>before_reads
        initial_wallet=low.wallet()
        mobile.signed(MOBILE); desktop.signed(DESKTOP)
        mobile.progress(10);desktop.progress(10)
        before_wallets=[a.wallet() for a in (mobile,desktop)]
        for actor in (mobile,desktop):
            expect(actor.locator("#ranked-enqueue")).to_be_enabled()
        assert all(not a.ranked_posts for a in (mobile,desktop,low,guest))
        join_ranked(mobile)
        expect(mobile.locator("#ranked-cancel")).to_be_visible()
        command("advance 90000")
        aged=mobile.refresh()
        assert aged["state"]=="searching" and aged["offerQuickChoice"] is True
        expect(mobile.locator("#ranked-quick-note")).to_be_visible()
        assert not mobile.room_posts
        # The explicit offer cancels one ranked ticket and only focuses Quick.
        stopped=mobile.submit(RANK+"cancel","#ranked-quick")
        assert stopped.ok and set(mobile.ranked_posts[-1][1])=={"ticketId"}
        expect(mobile.locator("#ranked-enqueue")).to_be_visible()
        expect(mobile.locator("#quick")).to_be_focused()
        assert not mobile.room_posts

        join_ranked(mobile);join_ranked(desktop)
        for actor in (mobile,desktop):
            actor.page.bring_to_front()
            expect(actor.locator("#ranked-ready")).to_be_visible(timeout=7000)
        first_proposal=ready(mobile)
        assert command("count")["starts"]==0 and not desktop.ranked_posts[-1][0].endswith("/ready")
        command("advance 10001")
        a=mobile.refresh();b=desktop.refresh()
        assert a["state"]=="searching" and b["state"]=="idle"
        assert command("count")["starts"]==0
        assert not mobile.room_posts and not desktop.room_posts
        expect(desktop.locator("#ranked-enqueue")).to_be_visible()
        join_ranked(desktop)

        for actor in (mobile,desktop):
            actor.page.bring_to_front()
            expect(actor.locator("#ranked-ready")).to_be_visible()
        second_proposal=ready(mobile)
        assert second_proposal!=first_proposal and command("count")["starts"]==0
        ready(desktop,expected=second_proposal)
        for actor in (mobile,desktop):
            actor.page.bring_to_front()
            expect(actor.locator("#ranked-status")).to_contain_text("игровой экран ещё не подключён")
            assert not actor.room_posts
        assert command("count")["starts"]==1
        assert mobile.ranked_posts and [path for path,_ in mobile.ranked_posts] == [
            RANK+"enqueue",RANK+"cancel",RANK+"enqueue",RANK+"ready",RANK+"ready"]
        assert [path for path,_ in desktop.ranked_posts] == [RANK+"enqueue",RANK+"enqueue",RANK+"ready"]
        assert [a.wallet() for a in (mobile,desktop)]==before_wallets
        assert_fit(mobile)
        regular_quick(low,guest,initial_wallet)


def disabled_flow(browser,origin):
    with actors(browser,origin,[320,1280]) as clients:
        for actor in clients:
            expect(actor.locator("#ranked-lobby")).to_have_count(0)
            assert actor.page.request.get(origin+RANK+"status").status==404
            assert actor.page.request.get(origin+"/ranked-lobby.mjs").status==404
            assert not actor.reads and not actor.ranked_posts
            expect(actor.locator("#quick")).to_be_visible()


if __name__=="__main__":
    with TemporaryDirectory(prefix="snake-ranked-web-qa-") as directory,sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ["CHROMIUM"],
                                   args=["--no-proxy-server","--disable-dev-shm-usage"])
        with app(Path(directory)/"off.sqlite",enabled=False) as (origin,_):
            disabled_flow(browser,origin)
        with app(Path(directory)/"enabled.sqlite") as (origin,command):
            enabled_flow(browser,origin,command)
        print(json.dumps({"chromium":browser.version,"widths":[320,1280],"flagOffNoUiOrRoute":True,
                          "guestAndNineMatchesCannotQueueViaUi":True,"eligibleCanQueue":True,
                          "readsNeverWrite":True,"twoExplicitReadyOneSyntheticStart":True,
                          "confirmedPeerRequeuedOnExpiry":True,"searchCancellation":True,
                          "quickNeverAutomaticAndActualMatchStillWorks":True,"walletAndHistoryUnchanged":True,
                          "nativeRankedGameTransport":False}))
        browser.close()
