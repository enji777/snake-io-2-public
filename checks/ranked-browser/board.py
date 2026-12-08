"""Actual loopback Chromium leaderboard UI; isolated synthetic board rows."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

from run import Actor, HERE, MOBILE, assert_fit, line_json


PANEL="#ranked-board"
STATUS="#ranked-board-status"
ROWS="#ranked-board-rows"
NEXT="#ranked-board-next"
PREV="#ranked-board-prev"
REFRESH="#ranked-board-refresh"
FORM="#ranked-board-alias-form"
FIELD="#ranked-board-alias"
SAVE="#ranked-board-alias-save"
HIDE="#ranked-board-alias-withdraw"
HIDE_DIALOG="#ranked-board-withdraw-dialog"
HIDE_ACCEPT="#ranked-board-withdraw-accept"
HIDE_CANCEL="#ranked-board-withdraw-cancel"
BOARD="/ranked/board"
ALIAS=BOARD+"/alias"
NAME="Синий Иней"
MATCHES=10


@contextmanager
def app(db,enabled=True):
    proc=subprocess.Popen(["node",str(HERE/"board-fixture.mjs"),str(db),"enabled" if enabled else "disabled"],
                          stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    try:
        origin=line_json(proc)["origin"]
        assert re.fullmatch(r"http://127\.0\.0\.1:[1-9][0-9]{0,4}",origin)
        yield origin
    finally:
        if proc.poll() is None:proc.terminate()
        try:
            _,err=proc.communicate(timeout=8)
        except subprocess.TimeoutExpired:
            proc.kill();proc.communicate();raise
        assert proc.returncode==0,(proc.returncode,err)


class BoardActor(Actor):
    def __init__(self,browser,origin,width):
        self.board_get_paths=[]
        super().__init__(browser,origin,width)
    def request(self,req):
        super().request(req)
        path=urlsplit(req.url)
        if req.method=="GET" and path.path==BOARD:
            self.board_get_paths.append(int(parse_qs(path.query).get("offset",["0"])[0]))
    def read_with(self,selector,offset=0):
        self.page.bring_to_front()
        with self.page.expect_response(lambda r:r.request.method=="GET" and urlsplit(r.url).path==BOARD
                                      and parse_qs(urlsplit(r.url).query).get("offset",["0"])==[str(offset)]) as receipt:
            button=self.locator(selector)
            button.tap() if self.touch else button.click()
        assert receipt.value.status==200,receipt.value.status
        return receipt.value.json()
    def open(self):
        return self.read_with(PANEL+" > summary")
    def count_rows(self,count):
        expect(self.locator(ROWS+" > li")).to_have_count(count)


@contextmanager
def actors(browser,origin,widths):
    clients=[]
    try:
        for width in widths:
            clients.append(BoardActor(browser,origin,width))
        yield clients
    finally:
        for client in reversed(clients):client.close()


def public_view(dto,*,guest=True):
    assert set(dto)=={"seasonId","rows","nextOffset","self"} and dto["seasonId"]=="test-season"
    rows=dto["rows"]
    assert isinstance(rows,list) and 0<=len(rows)<=MATCHES
    if guest:
        assert dto["self"] is None
    for row in rows:
        assert set(row)=={"place","displayName","rating","played","updatedAt"}
        assert isinstance(row["displayName"],str) and row["played"]>=10


def disabled(browser,origin):
    with actors(browser,origin,[320,1280]) as clients:
        for actor in clients:
            expect(actor.locator(PANEL)).to_have_count(0)
            assert actor.page.request.get(origin+BOARD).status==404
            assert actor.page.request.get(origin+"/ranked-board.mjs").status==404
            assert not actor.board_get_paths and not actor.ranked_posts


def enabled(browser,origin):
    with actors(browser,origin,[320,1280]) as (signed,guest):
        for actor in (signed,guest):
            expect(actor.locator(PANEL)).to_be_visible()
            assert not actor.board_get_paths and not actor.ranked_posts
        expect(guest.locator(FORM)).to_be_hidden()
        page=guest.open()
        public_view(page)
        assert page["nextOffset"]==10
        guest.count_rows(10)
        expect(guest.locator(ROWS+" li").first).to_contain_text("Сезонный 01")
        next_page=guest.read_with(NEXT,offset=10)
        public_view(next_page)
        assert next_page["nextOffset"] is None and [r["place"] for r in next_page["rows"]]==[11,12]
        guest.count_rows(2)
        expect(guest.locator(ROWS+" li").first).to_contain_text("Сезонный 11")
        assert guest.locator(NEXT).is_disabled() or not guest.locator(NEXT).is_visible()
        back=guest.read_with(PREV)
        public_view(back)
        guest.count_rows(10)
        assert guest.board_get_paths==[0,10,0] and not guest.ranked_posts

        signed.page.bring_to_front()
        expect(signed.locator("#ranked-status")).to_contain_text("Войди")
        signed.signed(MOBILE)
        initial_wallet=signed.wallet()
        private=signed.open()
        public_view(private,guest=False)
        assert set(private["self"])=={"accountId","displayName"} and private["self"]["displayName"] is None
        expect(signed.locator(FORM)).to_be_visible()
        expect(signed.locator(FIELD)).to_have_value("")
        assert_fit(signed)
        assert not signed.ranked_posts
        signed.locator(FIELD).fill(NAME)
        result=signed.submit(ALIAS,SAVE)
        assert result.ok and result.json()["self"]["displayName"]==NAME
        assert signed.ranked_posts==[(ALIAS,{"displayName":NAME})]
        expect(signed.locator(ROWS)).to_contain_text(NAME)
        expect(signed.locator(HIDE)).to_be_visible()
        visible=guest.read_with(REFRESH)
        public_view(visible)
        assert visible["rows"][0]["displayName"]==NAME
        expect(guest.locator(ROWS+" li").first).to_contain_text(NAME)
        expect(guest.locator(ROWS)).not_to_contain_text(MOBILE)
        expect(guest.locator(ROWS)).not_to_contain_text("монет")
        assert MOBILE not in json.dumps(visible,ensure_ascii=False)
        assert not guest.ranked_posts

        signed.page.bring_to_front()
        signed.page.reload(wait_until="domcontentloaded")
        saved=signed.open()
        public_view(saved,guest=False)
        assert saved["self"]["displayName"]==NAME
        expect(signed.locator(FIELD)).to_have_value(NAME)
        signed.press(signed.locator(HIDE))
        expect(signed.locator(HIDE_DIALOG)).to_be_visible()
        assert signed.ranked_posts==[(ALIAS,{"displayName":NAME})]
        signed.press(signed.locator(HIDE_CANCEL))
        expect(signed.locator(HIDE_DIALOG)).to_be_hidden()
        expect(signed.locator(HIDE)).to_be_focused()
        assert signed.ranked_posts==[(ALIAS,{"displayName":NAME})]
        expect(signed.locator(ROWS)).to_contain_text(NAME)
        signed.press(signed.locator(HIDE))
        result=signed.submit(ALIAS,HIDE_ACCEPT)
        assert result.ok and result.json()["self"]["displayName"] is None
        expect(signed.locator(ROWS)).not_to_contain_text(NAME)
        expect(signed.locator(FIELD)).to_have_value("")
        hidden=guest.read_with(REFRESH)
        public_view(hidden)
        assert all(r["displayName"]!=NAME for r in hidden["rows"])
        expect(guest.locator(ROWS)).not_to_contain_text(NAME)
        assert signed.ranked_posts==[(ALIAS,{"displayName":NAME}),(ALIAS,{"displayName":""})]
        assert not guest.ranked_posts and not guest.room_posts and not signed.room_posts
        assert signed.wallet()==initial_wallet


if __name__=="__main__":
    with TemporaryDirectory(prefix="snake-board-browser-") as directory,sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ["CHROMIUM"],
                                   args=["--no-proxy-server","--disable-dev-shm-usage"])
        with app(Path(directory)/"off.sqlite",enabled=False) as origin:
            disabled(browser,origin)
        with app(Path(directory)/"on.sqlite") as origin:
            enabled(browser,origin)
        print(json.dumps({"chromium":browser.version,"widths":[320,1280],"flagOffNoBoardUiOrRoute":True,
                          "guestReadsPublicAliasesWithoutPrivateData":True,"nextAndBackPagesNoWrites":True,
                          "signedPublishesAliasAndRestoresAfterReload":True,"withdrawCancelNoWrite":True,
                          "withdrawnAliasDisappearsForGuest":True,"walletAndHistoryUnchanged":True,
                          "rows":"synthetic fixture; not PostgreSQL"}))
        browser.close()
