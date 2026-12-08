"""Actual Chromium clans challenge witness; no match launch in this feature."""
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

from roster import refresh as refresh_clan
from run import CLAN, HERE, auth, check_width, mutate, native, profile, wallet


PATH=CLAN+"/challenges"
PANEL="#clan-scrimmage"
STATUS="#clan-scrimmage-status"
CREATE="#clan-scrimmage-create"
CREATE_SUBMIT="#clan-scrimmage-create-submit"
ACCEPT="#clan-scrimmage-accept"
ACCEPT_SUBMIT="#clan-scrimmage-accept-submit"
OWN_ROSTER="#clan-scrimmage-own-roster"
OTHER_ROSTER="#clan-scrimmage-opponent-roster"
REFRESH="#clan-scrimmage-refresh"
READY="Составы подтверждены. Матч ещё не запущен."
LEFT=("IceOwnerQA","IcePlayerQA")
RIGHT=("NightOwnerQA","NightPlayerQA")
OUTSIDER="ClanOutsideQA"
LEFT_TAG,RIGHT_TAG="ICE7","NIGHT7"


@contextmanager
def app(db,enabled=True):
    proc=subprocess.Popen(["node",str(HERE/"scrimmage-fixture.mjs"),str(db),"enabled" if enabled else "disabled"],
                          stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    try:
        assert select.select([proc.stdout],[],[],8)[0],"loopback server did not start"
        origin=json.loads(proc.stdout.readline())["origin"]
        assert re.fullmatch(r"http://127\.0\.0\.1:[1-9][0-9]{0,4}",origin)
        yield origin
    finally:
        if proc.poll() is None:proc.terminate()
        try:
            _,err=proc.communicate(timeout=8)
        except subprocess.TimeoutExpired:
            proc.kill();proc.communicate();raise
        assert proc.returncode==0,(proc.returncode,err)


def read(page,origin):
    me=page.request.get(origin+"/api/account/me")
    assert me.ok
    response=page.request.get(origin+PATH,headers={"X-Snake-Account-Id":str(me.json()["id"])})
    assert response.ok,(response.status,response.text())
    return response.json()


def refresh(page,ui,touch=False):
    page.bring_to_front()
    with page.expect_response(lambda r:r.request.method=="GET" and urlsplit(r.url).path==PATH) as hit:
        native(ui.locator(REFRESH),touch)
    assert hit.value.ok
    return hit.value.json()


def submit(page,ui,selector,suffix="",touch=False):
    page.bring_to_front()
    with page.expect_response(lambda r:r.request.method=="POST" and urlsplit(r.url).path==PATH+suffix) as reply:
        native(ui.locator(selector),touch)
    assert reply.value.ok,(reply.value.status,reply.value.text())
    assert reply.value.request.headers.get("x-snake-account-id")
    return reply.value.json()


def create_clan(page,ui,name,tag,touch=False):
    page.bring_to_front()
    form=ui.locator("#clan-create")
    form.locator("[name=name]").fill(name)
    form.locator("[name=tag]").fill(tag)
    created=mutate(page,form.locator("[type=submit]"),touch=touch,status=201)
    assert created["clan"]["tag"]==tag and created["clan"]["role"]=="owner"
    expect(ui.locator("#clan-name")).to_contain_text(name)


def invite_clan(owner,owner_ui,peer,peer_ui,nick,touch=False):
    owner.bring_to_front()
    form=owner_ui.locator("#clan-invite")
    form.locator("[name=username]").fill(nick)
    mutate(owner,form.locator("[type=submit]"),"/invite",touch=touch)
    refresh_clan(peer,peer_ui)
    choice=peer_ui.locator("#clan-invitations [data-clan-accept]")
    expect(choice).to_have_count(1)
    result=mutate(peer,choice,"/accept")
    assert result["clan"]["role"]=="member"


def choose(form,people):
    for field,name in zip(("first","second"),people):
        element=form.locator(f'[name="{field}"]')
        option=element.locator("option").filter(has_text=name)
        expect(option).to_have_count(1)
        value=option.get_attribute("value")
        assert value
        element.select_option(value=value)
        expect(element).to_have_value(value)


def confirmed(ui,data,own,other,opponent_tag,challenge_id):
    challenge=data["challenge"]
    assert challenge["id"]==challenge_id and challenge["state"]=="ready"
    assert challenge["opponentTag"]==opponent_tag
    assert challenge["ownRoster"]==list(own) and challenge["opponentRoster"]==list(other)
    for name in own:expect(ui.locator(OWN_ROSTER)).to_contain_text(name)
    for name in other:expect(ui.locator(OTHER_ROSTER)).to_contain_text(name)
    expect(ui.locator(STATUS)).to_contain_text(READY)
    expect(ui.locator(ACCEPT)).to_be_hidden()
    assert_fit(ui)


def assert_fit(ui):
    assert ui.locator(PANEL).evaluate("el=>el.ownerDocument.documentElement.scrollWidth <= el.ownerDocument.documentElement.clientWidth+1")


def off(browser,origin):
    for width in (320,1280):
        with profile(browser,origin,width,width==320) as (page,ui,posts):
            auth(page,ui,f"ScrimFlagOff{width}",touch=width==320)
            expect(ui.locator("#clans")).to_be_visible()
            expect(ui.locator(PANEL)).to_have_count(0)
            assert page.request.get(origin+PATH).status==404 and posts==[]


def enabled(browser,origin):
    with ExitStack() as stack:
        actors=[stack.enter_context(profile(browser,origin,width,width==320)) for width in (320,1280,1280,1280,1280)]
        names=(LEFT[0],RIGHT[0],LEFT[1],RIGHT[1],OUTSIDER)
        auto_match=[]
        for index,((page,ui,_),name) in enumerate(zip(actors,names)):
            page.on("request",lambda req:auto_match.append(urlsplit(req.url).path) if
                    req.method=="POST" and urlsplit(req.url).path in ("/room","/ranked/enqueue","/ranked/ready") else None)
            auth(page,ui,name,touch=index==0)
        balances=[wallet(page,origin) for page,_,_ in actors]
        (left,a,left_writes),(right,b,right_writes),(lm,lm_ui,lm_writes),(rm,rm_ui,rm_writes),(other,other_ui,other_writes)=actors
        create_clan(left,a,"Ледяная Команда",LEFT_TAG,touch=True)
        create_clan(right,b,"Ночная Команда",RIGHT_TAG)
        invite_clan(left,a,lm,lm_ui,LEFT[1],touch=True)
        invite_clan(right,b,rm,rm_ui,RIGHT[1])
        for page,ui,roster,touch in ((left,a,LEFT,True),(right,b,RIGHT,False)):
            expect(ui.locator(PANEL)).to_be_visible()
            current=refresh(page,ui,touch)
            assert current["challenge"] is None
            assert {x["name"] for x in current["roster"]}==set(roster)
            assert not [path for path in (left_writes+right_writes) if path.startswith(PATH)]
        left.bring_to_front()
        expect(a.locator(CREATE)).to_be_visible()
        a.locator(CREATE+' [name="opponentTag"]').fill(RIGHT_TAG)
        choose(a.locator(CREATE),LEFT)
        drafted=submit(left,a,CREATE_SUBMIT,touch=True)["challenge"]
        assert drafted["state"]=="pending" and drafted["outgoing"] and drafted["opponentTag"]==RIGHT_TAG
        assert drafted["ownRoster"]==list(LEFT)
        challenge_id=drafted["id"]
        assert not auto_match
        expect(other_ui.locator(PANEL)).to_be_hidden()
        outsider=read(other,origin)
        assert outsider["clan"] is None and outsider["challenge"] is None
        assert not other_writes
        create_clan(other,other_ui,"Своя Команда","THIRD7")
        unrelated=read(other,origin)
        assert unrelated["clan"]["role"]=="owner" and unrelated["clan"]["tag"]=="THIRD7"
        assert unrelated["challenge"] is None and other_writes==[CLAN]

        pending=refresh(right,b)["challenge"]
        assert pending["id"]==challenge_id and pending["state"]=="pending" and not pending["outgoing"]
        assert pending["opponentTag"]==LEFT_TAG and pending["opponentRoster"]==list(LEFT)
        expect(b.locator(ACCEPT)).to_be_visible()
        assert [path for path in right_writes if path.startswith(PATH)]==[]
        choose(b.locator(ACCEPT),RIGHT)
        assert [path for path in right_writes if path.startswith(PATH)]==[]
        accepted=submit(right,b,ACCEPT_SUBMIT,suffix="/accept")
        confirmed(b,accepted,RIGHT,LEFT,LEFT_TAG,challenge_id)
        confirmed(a,refresh(left,a,touch=True),LEFT,RIGHT,RIGHT_TAG,challenge_id)
        check_width(a.locator("#clans"))
        assert [path for path in left_writes if path.startswith(PATH)]==[PATH]
        assert [path for path in right_writes if path.startswith(PATH)]==[PATH+"/accept"]
        assert lm_writes==[CLAN+"/accept"] and rm_writes==[CLAN+"/accept"] and other_writes==[CLAN]
        assert read(other,origin)["challenge"] is None
        assert not auto_match
        assert [wallet(page,origin) for page,_,_ in actors]==balances
        return challenge_id,balances[:2]


def after_restart(browser,origin,challenge_id,balances):
    for index,(own,other,tag,width) in enumerate(((LEFT,RIGHT,RIGHT_TAG,320),(RIGHT,LEFT,LEFT_TAG,1280))):
        with profile(browser,origin,width,width==320) as (page,ui,posts):
            auth(page,ui,own[0],touch=width==320,register=False)
            expect(ui.locator(PANEL)).to_be_visible()
            confirmed(ui,refresh(page,ui,width==320),own,other,tag,challenge_id)
            assert wallet(page,origin)==balances[index] and not posts


if __name__=="__main__":
    with TemporaryDirectory(prefix="snake-clan-scrimmage-browser-") as directory,sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ["CHROMIUM"],
                                   args=["--no-proxy-server","--disable-dev-shm-usage"])
        with app(Path(directory)/"off.sqlite",enabled=False) as origin:
            off(browser,origin)
        db=Path(directory)/"on.sqlite"
        with app(db) as origin:
            challenge,balances=enabled(browser,origin)
        with app(db) as origin:
            after_restart(browser,origin,challenge,balances)
        print(json.dumps({"chromium":browser.version,"widths":[320,1280],"accounts":5,
                          "flagOffNoChallengeUiOrRoute":True,"twoClansFourSelectedMembers":True,
                          "explicitProposalAndAcceptNoAutomaticPosts":True,"frozenVisibleRostersAcrossSqliteRestart":True,
                          "outsiderCannotSeeChallenge":True,"noQuickOrMatchLaunchAndNoCoins":True}))
        browser.close()
