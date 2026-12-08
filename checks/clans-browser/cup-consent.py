"""Actual loopback Chromium proof for two independent cup-specific leader consents."""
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

from run import HERE, check_width, native, profile, wallet
from scrimmage import (
    ACCEPT, ACCEPT_SUBMIT, CREATE, CREATE_SUBMIT,
    choose, create_clan, invite_clan, refresh, submit,
)


_signup = runpy.run_path(str(HERE / "cup-registration.py"))
NAMES = _signup["NAMES"]
TEAMS = _signup["TEAMS"]
signed = _signup["signed"]
count = _signup["count"]
semis = _signup["semis"]
CUP = _signup["PANEL"]
CONSENT = "/clan-cup/consent"
PANEL = "#clan-cup-consent"
TITLE, STATUS, BUTTON = (PANEL + "-" + key for key in ("title", "status", "submit"))
LEFT, RIGHT = TEAMS[0], TEAMS[3]
CAPTAINS = (LEFT[2], RIGHT[2])
MEMBERS = (LEFT[3], RIGHT[3])
UNRELATED = TEAMS[1][2]


@contextmanager
def app(db,enabled=True):
    proc = subprocess.Popen(
        ["node",str(HERE/"cup-consent-fixture.mjs"),str(db),"enabled" if enabled else "disabled"],
        stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,
    )
    try:
        assert select.select([proc.stdout],[],[],10)[0], "local consent fixture did not start"
        origin=json.loads(proc.stdout.readline())["origin"]
        assert re.fullmatch(r"http://127\.0\.0\.1:[1-9][0-9]{0,4}",origin)
        yield origin
    finally:
        if proc.poll() is None:
            proc.terminate()
        try:
            _,err=proc.communicate(timeout=8)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.communicate()
            raise
        assert proc.returncode==0,(proc.returncode,err)


def open_profile(a):
    a.page.bring_to_front()
    if a.touch:
        native(a.page.locator("#shell-account-button"),True)
        a.ui=a.page.frame_locator("#shell-profile-frame")
    else:
        a.page.goto(a.origin+"/profile",wait_until="domcontentloaded")
        a.ui=a.page
    expect(a.loc("#nick")).to_have_text(a.name)


def prepare_challenge(left,right):
    for actor in (left,right):
        open_profile(actor)
        assert refresh(actor.page,actor.ui,actor.touch)["challenge"] is None
    left.page.bring_to_front()
    left.loc(CREATE+' [name="opponentTag"]').fill(RIGHT[0])
    choose(left.loc(CREATE),LEFT[2:])
    proposed=submit(left.page,left.ui,CREATE_SUBMIT,touch=True)["challenge"]
    assert proposed["state"]=="pending"
    challenge=proposed["id"]
    assert refresh(right.page,right.ui)["challenge"]["id"]==challenge
    choose(right.loc(ACCEPT),RIGHT[2:])
    confirmed=submit(right.page,right.ui,ACCEPT_SUBMIT,suffix="/accept")["challenge"]
    assert confirmed["id"]==challenge and confirmed["state"]=="ready"
    assert confirmed["ownRoster"]==list(RIGHT[2:]) and confirmed["opponentRoster"]==list(LEFT[2:])
    return challenge


def consent_posts(a):
    return [post for post in a.posts if post[0] == CONSENT]


def read(a):
    # A passive API read with the same signed browser's session and current identity.
    me=a.page.request.get(a.origin+"/api/account/me")
    assert me.ok
    user=me.json()["id"]
    r=a.page.request.get(a.origin+CONSENT,headers={"X-Snake-Account-Id":str(user)})
    assert r.ok,(r.status,r.text())
    data=r.json()
    assert data["accountId"]==user and set(data)=={"accountId","consent"}
    return data["consent"]


def check_state(a, challenge, status, *, mine=False, can=False):
    expected={"game":1,"challengeId":challenge,"status":status,"myConsent":mine,"canConsent":can}
    assert read(a)==expected,(a.name,expected,read(a))
    return expected


def see(a, visible=True, can=False, message=None):
    if not visible:
        expect(a.loc(PANEL)).to_be_hidden()
        return
    expect(a.loc(PANEL)).to_be_visible()
    expect(a.loc(TITLE)).to_have_text("Полуфинал 1 · согласие на матч")
    if can:
        expect(a.loc(BUTTON)).to_be_visible()
        expect(a.loc(BUTTON)).to_be_enabled()
    else:
        expect(a.loc(BUTTON)).to_be_hidden()
    if message:
        expect(a.loc(STATUS)).to_contain_text(message)
    if a.touch:
        check_width(a.loc(PANEL))


def approve(a,challenge):
    assert not consent_posts(a)
    with a.page.expect_response(lambda r:r.request.method=="POST" and urlsplit(r.url).path==CONSENT) as response:
        a.press(BUTTON)
    assert response.value.ok,(response.value.status,response.value.text())
    assert response.value.request.headers.get("x-snake-account-id")
    assert consent_posts(a)==[(CONSENT,{"game":1,"challengeId":challenge})]
    return response.value.json()["consent"]


def create_and_consent(browser,origin):
    with ExitStack() as stack:
        actors={name:signed(stack,browser,origin,name,320 if i==0 else 1280)
                for i,name in enumerate(NAMES)}
        balances={name:wallet(a.page,origin) for name,a in actors.items()}
        for tag,title,cap,member in TEAMS:
            a,b=actors[cap],actors[member]
            create_clan(a.page,a.ui,title,tag,touch=a.touch)
            invite_clan(a.page,a.ui,b.page,b.ui,member,touch=a.touch)
        for tag,_,cap,member in TEAMS:
            a=actors[cap]
            a.home()
            a.refresh()
            assert a.register(member)["myEntry"]["tag"]==tag
        a,b=(actors[n] for n in CAPTAINS)
        for name in (*CAPTAINS,*MEMBERS,UNRELATED):
            peer=actors[name]
            peer.home()
            count(peer,4)
            assert read(peer) is None
            see(peer,visible=False)
        bracket=semis(a)
        challenge=prepare_challenge(a,b)
        c,d=(actors[n] for n in MEMBERS)
        outsider=actors[UNRELATED]
        for peer,can in ((a,True),(b,True),(c,False),(d,False),(outsider,False)):
            peer.home()
            if peer is outsider:
                assert read(peer) is None
                see(peer,visible=False)
            else:
                check_state(peer,challenge,"none",can=can)
                see(peer,can=can,message="Согласий пока нет." if can else None)
            assert not consent_posts(peer) and not peer.launches

        first=approve(a,challenge)
        assert first==check_state(a,challenge,"one",mine=True)
        see(a,message="Ты согласился. Ждём второго капитана.")
        check_state(b,challenge,"one",can=True)
        check_state(c,challenge,"one")
        assert not consent_posts(b) and not consent_posts(c) and not consent_posts(d)
        # Re-read from the other browser before using its independently enabled action.
        b.refresh()
        see(b,can=True,message="Второй капитан уже согласился.")
        second=approve(b,challenge)
        assert second==check_state(b,challenge,"both",mine=True)
        for peer in (a,b,c,d,outsider):
            peer.refresh()
            if peer is outsider:
                assert read(peer) is None
                see(peer,visible=False)
            else:
                check_state(peer,challenge,"both",mine=peer in (a,b))
                see(peer,message="Оба капитана согласились. Матч пока не запущен.")
                expect(peer.loc("#clan-team-canvas")).to_be_hidden()
            assert semis(peer)==bracket
            assert not peer.launches
        assert len(consent_posts(a))==len(consent_posts(b))==1
        assert all(not consent_posts(p) for p in (c,d,outsider))
        assert {name:wallet(peer.page,origin) for name,peer in actors.items()}==balances
        return challenge,bracket,balances


def after_restart(browser,origin,challenge,bracket,balances):
    for name in (*CAPTAINS,*MEMBERS,UNRELATED):
        with ExitStack() as stack:
            a=signed(stack,browser,origin,name,320 if name==CAPTAINS[0] else 1280,register=False)
            a.home()
            if name==UNRELATED:
                assert read(a) is None
                see(a,visible=False)
            else:
                check_state(a,challenge,"both",mine=name in CAPTAINS)
                see(a,message="Оба капитана согласились. Матч пока не запущен.")
                expect(a.loc("#clan-team-canvas")).to_be_hidden()
            assert semis(a)==bracket
            assert wallet(a.page,origin)==balances[name]
            assert not a.posts and not a.launches


if __name__=="__main__":
    with TemporaryDirectory(prefix="snake-cup-consent-browser-") as directory,sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ["CHROMIUM"],
                                   args=["--no-proxy-server","--disable-dev-shm-usage"])
        temp=Path(directory)
        with app(temp/"ordinary-cup.sqlite",enabled=False) as origin:
            with profile(browser,origin) as (page,_,_):
                page.goto(origin+"/",wait_until="domcontentloaded")
                assert page.locator(CUP).count()==1
                assert page.locator(CUP+"[data-clan-cup-consent]").count()==0
                assert page.request.get(origin+CONSENT).status==404
        db=temp/"cup-consent.sqlite"
        with app(db) as origin:
            challenge,bracket,balances=create_and_consent(browser,origin)
        with app(db) as origin:
            after_restart(browser,origin,challenge,bracket,balances)
        print(json.dumps({"chromium":browser.version,"widths":[320,1280],"clans":4,
                          "captainsExplicitlyApproveExactChallengeIndependently":True,
                          "membersReadOnlyAndUnrelatedSignedSeesNoConsent":True,
                          "sameDualConsentAfterSqliteRestart":True,"consentFlagOffByDefault":True,
                          "noMatchLaunchWalletOrOrdinaryHistoryChange":True,"hostingTouched":False}))
        browser.close()
