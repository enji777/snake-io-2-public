"""Actual Chromium private ranked outcome filing after one real local duel."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlencode, urlsplit

from playwright.sync_api import expect, sync_playwright

from live import FINAL, FINAL_TITLE, LEAVE, LEAVE_ACCEPT, clients
from run import Actor, DESKTOP, HERE, MOBILE, RANK, assert_fit, join_ranked, line_json, ready


REVIEW=RANK+"review"
PANEL="#ranked-review"
FORM="#ranked-review-form"
SELECT=FORM+' [name=reason][value="result"]'
SUBMIT="#ranked-review-submit"
TICKET="#ranked-review-ticket"


@contextmanager
def app(db,enabled=True):
    proc=subprocess.Popen(["node",str(HERE/"review-fixture.mjs"),str(db),"enabled" if enabled else "disabled"],
                          stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    try:
        origin=line_json(proc)["origin"]
        assert re.fullmatch(r"http://127\.0\.0\.1:[1-9][0-9]{0,4}",origin)
        def counts():
            proc.stdin.write("count\n");proc.stdin.flush()
            return line_json(proc)
        yield origin,counts
    finally:
        if proc.poll() is None:proc.terminate()
        try:
            _,err=proc.communicate(timeout=8)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.communicate()
            raise
        assert proc.returncode==0,(proc.returncode,err)


def rank_receipt(actor,match_id):
    final=actor.wire_final()
    assert final["matchId"]==match_id and final["result"]["cause"]=="forfeit_leave"
    return final["result"]


def read_review(actor,match_id):
    reply=actor.page.request.get(actor.origin+REVIEW+"?"+urlencode({"matchId":match_id}))
    assert reply.ok,reply.status
    return reply.json()


def label(actor,result):
    expect(actor.locator(FINAL)).to_be_visible()
    expect(actor.locator(FINAL_TITLE)).to_contain_text("Победа" if result["outcome"]=="win" else "Поражение")
    course=re.compile(r"1[\s\u00a0\u202f]?012" if result["ratingAfter"]==1012 else "988")
    expect(actor.locator(FINAL)).to_contain_text(course)


def off(browser,origin):
    for width in (320,1280):
        actor=Actor(browser,origin,width)
        try:
            expect(actor.locator(PANEL)).to_have_count(0)
            unknown="rank_"+"0"*64
            assert actor.page.request.get(origin+REVIEW+"?"+urlencode({"matchId":unknown})).status==404
            assert not actor.ranked_posts and not actor.room_posts
        finally:
            actor.close()


def run(browser,origin,counts):
    with clients(browser,origin) as (own,peer):
        for actor,name in ((own,MOBILE),(peer,DESKTOP)):
            actor.page.bring_to_front()
            expect(actor.locator("#ranked-status")).to_contain_text("Войди")
            actor.signed(name)
            actor.progress(10)
            expect(actor.locator(PANEL)).to_be_hidden()
        wallets=[actor.wallet() for actor in (own,peer)]
        for actor in (own,peer):
            join_ranked(actor)
        for actor in (own,peer):
            actor.page.bring_to_front()
            expect(actor.locator("#ranked-ready")).to_be_visible()
        proposal=ready(own);ready(peer,expected=proposal)
        for actor in (own,peer):
            actor.page.bring_to_front()
            actor.snapshot("countdown")
        active=[actor.snapshot("active") for actor in (own,peer)]
        match_id=active[0]["matchId"]
        assert match_id==active[1]["matchId"] and active[0]["seatId"]!=active[1]["seatId"]
        assert counts()=={"started":1,"settled":0,"tickets":0}
        for actor in (own,peer):
            expect(actor.locator(PANEL)).to_be_hidden()
        own.press(own.locator(LEAVE))
        reply=own.submit(RANK+"leave",LEAVE_ACCEPT)
        assert reply.ok
        outcomes=[rank_receipt(actor,match_id) for actor in (own,peer)]
        assert [x["delta"] for x in outcomes]==[-12,12] and [x["ratingAfter"] for x in outcomes]==[988,1012]
        for actor,outcome in zip((own,peer),outcomes):
            actor.page.bring_to_front()
            label(actor,outcome)
            expect(actor.locator(PANEL)).to_be_visible()
            expect(actor.locator(FORM)).to_be_visible()
            assert actor.locator(FORM+" input:checked").count()==0
        assert_fit(own)
        assert counts()=={"started":1,"settled":1,"tickets":0}
        before=[read_review(actor,match_id) for actor in (own,peer)]
        assert before==[{"accountId":a["accountId"],"canSubmit":True,"ticket":None} for a in active]
        assert all(path!=REVIEW for actor in (own,peer) for path,_ in actor.ranked_posts)

        own.press(own.locator(SELECT))
        expect(own.locator(SELECT)).to_be_checked()
        assert counts()=={"started":1,"settled":1,"tickets":0}
        assert all(path!=REVIEW for path,_ in own.ranked_posts)
        result=own.submit(REVIEW,SUBMIT)
        assert result.status==200
        assert result.request.headers.get("x-snake-account-id")==str(active[0]["accountId"])
        sent=[body for path,body in own.ranked_posts if path==REVIEW]
        assert sent==[{"matchId":match_id,"reason":"result"}]
        accepted=result.json()
        assert set(accepted)=={"accountId","canSubmit","ticket"}
        assert accepted["accountId"]==active[0]["accountId"] and not accepted["canSubmit"]
        ticket=accepted["ticket"]
        assert set(ticket)=={"reason","status","createdAt"} and ticket["status"]=="open" and ticket["reason"]=="result"
        expect(own.locator(TICKET)).to_contain_text("На рассмотрении")
        assert counts()=={"started":1,"settled":1,"tickets":1}
        assert read_review(peer,match_id)==before[1]
        expect(peer.locator(TICKET)).to_be_hidden()
        assert all(path!=REVIEW for path,_ in peer.ranked_posts)

        own.page.bring_to_front()
        own.page.reload(wait_until="domcontentloaded")
        assert rank_receipt(own,match_id)==outcomes[0]
        expect(own.locator(TICKET)).to_contain_text("На рассмотрении")
        assert read_review(own,match_id)==accepted
        assert rank_receipt(peer,match_id)==outcomes[1]
        label(own,outcomes[0]);label(peer,outcomes[1])
        assert counts()=={"started":1,"settled":1,"tickets":1}
        assert [actor.wallet() for actor in (own,peer)]==wallets
        assert [path for path,_ in own.ranked_posts if path==REVIEW]==[REVIEW]
        assert all(path!=REVIEW for path,_ in peer.ranked_posts)
        assert not own.room_posts and not peer.room_posts


if __name__=="__main__":
    with TemporaryDirectory(prefix="snake-ranked-review-browser-") as directory,sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ["CHROMIUM"],
                                   args=["--no-proxy-server","--disable-dev-shm-usage"])
        with app(Path(directory)/"off.sqlite",enabled=False) as (origin,_):
            off(browser,origin)
        with app(Path(directory)/"review.sqlite") as (origin,counts):
            run(browser,origin,counts)
        print(json.dumps({"chromium":browser.version,"widths":[320,1280],"reviewFlagOffNoUiOrRoute":True,
                          "oneRankedConfirmedFinalAndPrivateTicket":True,"noPostOnFinalOrReasonSelection":True,
                          "oneExplicitReviewPost":True,"reporterReloadSeesOwnTicket":True,
                          "opponentCannotReadReporterTicket":True,"originalRatingOutcomeWalletHistoryUnchanged":True,
                          "ledgerAndTicketStore":"synthetic fixture; not PostgreSQL"}))
        browser.close()
