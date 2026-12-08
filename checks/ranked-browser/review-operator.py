"""Actual Chromium readback of private operator decisions after ranked play."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlencode

from playwright.sync_api import expect, sync_playwright

from live import LEAVE, LEAVE_ACCEPT, clients
from review import FORM, PANEL, REVIEW, SUBMIT, TICKET, label, off, rank_receipt, read_review
from run import Actor, DESKTOP, HERE, MOBILE, RANK, assert_fit, join_ranked, line_json, ready


TITLE="#ranked-review-ticket-title"
DECISION="#ranked-review-ticket-decision"
RESOLVED="#ranked-review-ticket-resolved"
REFRESH="#ranked-review-refresh"
CHOICES=(("result","reviewed_no_change","Рассмотрено"),("conduct","needs_escalation","Нужно дополнительное рассмотрение"))


@contextmanager
def app(db,enabled=True):
    proc=subprocess.Popen(["node",str(HERE/"review-operator-fixture.mjs"),str(db),"enabled" if enabled else "disabled"],
                          stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    try:
        origin=line_json(proc)["origin"]
        assert re.fullmatch(r"http://127\.0\.0\.1:[1-9][0-9]{0,4}",origin)
        def control(command):
            proc.stdin.write(command+"\n");proc.stdin.flush()
            return line_json(proc)
        yield origin,control
    finally:
        if proc.poll() is None:proc.terminate()
        try:
            _,err=proc.communicate(timeout=8)
        except subprocess.TimeoutExpired:
            proc.kill();proc.communicate()
            raise
        assert proc.returncode==0,(proc.returncode,err)


def refresh_player(actor,status,tail):
    result=actor.submit(REVIEW,REFRESH,method="GET")
    assert result.ok,result.status
    output=result.json()
    assert not output["canSubmit"] and output["ticket"]["status"]=="reviewed"
    assert output["ticket"]["decision"]==status
    assert set(output["ticket"])=={"reason","status","decision","createdAt","resolvedAt"}
    assert output["ticket"]["resolvedAt"]>=output["ticket"]["createdAt"]
    expect(actor.locator(TITLE)).to_have_text(tail)
    expect(actor.locator(DECISION)).to_be_visible()
    expect(actor.locator(DECISION)).not_to_be_empty()
    expect(actor.locator(RESOLVED)).to_contain_text("UTC")
    expect(actor.locator(FORM)).to_be_hidden()
    return output


def choose(actor,reason,match_id):
    selector=FORM+' [name=reason][value="'+reason+'"]'
    expect(actor.locator(FORM)).to_be_visible()
    assert actor.locator(FORM+" input:checked").count()==0
    actor.press(actor.locator(selector))
    expect(actor.locator(selector)).to_be_checked()
    assert all(path!=REVIEW for path,_ in actor.ranked_posts)
    sent=actor.submit(REVIEW,SUBMIT)
    assert sent.ok and sent.json()["ticket"]["status"]=="open"
    assert [body for path,body in actor.ranked_posts if path==REVIEW]==[{"matchId":match_id,"reason":reason}]
    expect(actor.locator(TITLE)).to_have_text("На рассмотрении")
    return sent.json()["ticket"]


def run(browser,origin,control):
    with clients(browser,origin) as (own,peer):
        for actor,name in ((own,MOBILE),(peer,DESKTOP)):
            actor.page.bring_to_front()
            expect(actor.locator("#ranked-status")).to_contain_text("Войди")
            actor.signed(name)
            actor.progress(10)
        before=[a.wallet() for a in (own,peer)]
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
        assert active[1]["matchId"]==match_id and active[0]["seatId"]!=active[1]["seatId"]
        own.press(own.locator(LEAVE))
        assert own.submit(RANK+"leave",LEAVE_ACCEPT).ok
        results=[rank_receipt(actor,match_id) for actor in (own,peer)]
        assert [x["ratingAfter"] for x in results]==[988,1012]
        assert control("count")=={"started":1,"settled":1,"tickets":0}

        choose(own,CHOICES[0][0],match_id)
        own_id,peer_id=[p["accountId"] for p in active]
        assert control(f"decision {own_id} {CHOICES[0][1]}")=={"status":CHOICES[0][1]}
        reviewed=refresh_player(own,CHOICES[0][1],CHOICES[0][2])
        assert reviewed["accountId"]==own_id and reviewed["ticket"]["reason"]==CHOICES[0][0]
        expect(own.locator(DECISION)).to_contain_text(re.compile("без измен",re.I))
        assert read_review(peer,match_id)=={"accountId":peer_id,"canSubmit":True,"ticket":None}
        expect(peer.locator(TICKET)).to_be_hidden()
        assert_fit(own)

        choose(peer,CHOICES[1][0],match_id)
        assert control(f"decision {peer_id} {CHOICES[1][1]}")=={"status":CHOICES[1][1]}
        escalated=refresh_player(peer,CHOICES[1][1],CHOICES[1][2])
        assert escalated["accountId"]==peer_id and escalated["ticket"]["reason"]==CHOICES[1][0]
        assert read_review(own,match_id)==reviewed
        assert read_review(peer,match_id)==escalated
        expect(own.locator(TITLE)).not_to_contain_text(CHOICES[1][2])
        expect(peer.locator(TITLE)).to_have_text(CHOICES[1][2])

        guest=Actor(browser,origin,1280)
        try:
            unauth=guest.page.request.get(origin+REVIEW+"?"+urlencode({"matchId":match_id}))
            assert unauth.status==401 and unauth.json()=={"error":"login_required"}
            expect(guest.locator(PANEL)).to_be_hidden()
            assert not guest.ranked_posts and not guest.room_posts
        finally:
            guest.close()

        own.page.bring_to_front()
        own.page.reload(wait_until="domcontentloaded")
        assert rank_receipt(own,match_id)==results[0]
        expect(own.locator(TITLE)).to_have_text(CHOICES[0][2])
        assert rank_receipt(peer,match_id)==results[1]
        for actor,outcome,(reason,_,_) in zip((own,peer),results,CHOICES):
            label(actor,outcome)
            assert [body for path,body in actor.ranked_posts if path==REVIEW]==[{"matchId":match_id,"reason":reason}]
            assert not actor.room_posts
        assert [a.wallet() for a in (own,peer)]==before
        assert control("count")=={"started":1,"settled":1,"tickets":2}


if __name__=="__main__":
    with TemporaryDirectory(prefix="snake-review-operator-browser-") as directory,sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ["CHROMIUM"],
                                   args=["--no-proxy-server","--disable-dev-shm-usage"])
        with app(Path(directory)/"off.sqlite",enabled=False) as (origin,_):
            off(browser,origin)
        with app(Path(directory)/"on.sqlite") as (origin,control):
            run(browser,origin,control)
        print(json.dumps({"chromium":browser.version,"widths":[320,1280],"reviewFlagOffNoUiOrRoute":True,
                          "reviewedAndEscalatedViaOwnRefresh":True,"otherParticipantOnlySeesOwnTicket":True,
                          "guestCannotSeePrivateTicket":True,"noNewPostOnDecisionsRefreshOrReload":True,
                          "sameRankedResultsWalletAndHistory":True,"operator":"trusted stdin fixture; not a production action"}))
        browser.close()
