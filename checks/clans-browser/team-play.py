"""Actual loopback Chromium proof for 4-player clan-ready and team controls."""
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

from run import HERE, auth, native, profile, wallet
from scrimmage import (
    ACCEPT, ACCEPT_SUBMIT, CREATE, CREATE_SUBMIT, LEFT, LEFT_TAG, RIGHT, RIGHT_TAG,
    choose, confirmed, create_clan, invite_clan, refresh, submit,
)


ROOT="/clan-play/"
PANEL="#clan-team-play"
READY="#clan-team-play-ready"
READY_COUNT="#clan-team-play-ready-count"
CANVAS="#clan-team-canvas"
TEAM_SCORE=("#clan-team-amber-score","#clan-team-mint-score")
SESSION=(HERE.parent/"ranked-browser"/"live-observe.js").read_text()
OBSERVER=SESSION.replace("/ranked/live",ROOT+"live").replace("rankedLiveWitness","clanPlayWitness").replace("ranked-canvas","clan-team-canvas")


@contextmanager
def app(db):
    proc=subprocess.Popen(["node",str(HERE/"team-play-fixture.mjs"),str(db)],
                          stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    try:
        assert select.select([proc.stdout],[],[],8)[0],"local team server did not start"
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


class Seat:
    def __init__(self,profile_state,origin,name,touch):
        self.page,self.profile,self.clan_posts=profile_state
        self.origin,self.name,self.touch=origin,name,touch
        self.posts,self.other,self.live=[],[],[]
        self.page.on("request",self.request)
        self.page.on("response",self.response)
    def request(self,req):
        if req.method!="POST":return
        path=urlsplit(req.url).path
        if path.startswith(ROOT):
            self.posts.append((path,req.post_data_json))
        if path in ("/room","/ranked/enqueue","/ranked/ready"):
            self.other.append(path)
    def response(self,reply):
        if reply.request.method=="GET" and urlsplit(reply.url).path==ROOT+"live":
            self.live.append((reply.status,reply.headers.get("content-type","")))
    def loc(self,selector):
        return self.page.locator(selector)
    def home(self):
        self.page.bring_to_front()
        self.page.add_init_script(OBSERVER)
        self.page.goto(self.origin+"/",wait_until="domcontentloaded")
        expect(self.loc("#shell-player")).to_have_text(self.name)
        expect(self.loc(PANEL)).to_be_visible(timeout=7000)
    def status(self):
        r=self.page.request.get(self.origin+ROOT+"status")
        assert r.ok,(r.status,r.text())
        return r.json()
    def press(self,selector):
        self.page.bring_to_front()
        native(self.loc(selector),self.touch)
    def ready(self):
        with self.page.expect_response(lambda r:r.request.method=="POST" and urlsplit(r.url).path==ROOT+"ready") as hit:
            self.press(READY)
        assert hit.value.ok,(hit.value.status,hit.value.text())
        return hit.value.json()
    def wire(self,phase):
        self.page.bring_to_front()
        return self.page.wait_for_function(
            """phase => clanPlayWitness.events.find(e=>e.value.snapshot?.phase===phase)?.value""",
            arg=phase,timeout=14000).json_value()
    def steer(self):
        self.page.bring_to_front()
        board=self.loc(CANVAS)
        expect(board).to_be_visible()
        with self.page.expect_response(lambda r:r.request.method=="POST" and urlsplit(r.url).path==ROOT+"input") as hit:
            if self.touch:
                dims=board.bounding_box()
                assert dims and dims["width"]>0
                board.tap(position={"x":dims["width"]*.22,"y":dims["height"]*.13})
            else:
                board.focus()
                board.press("ArrowUp")
        reply=hit.value
        assert reply.ok,(reply.status,reply.text())
        sent=reply.request.post_data_json
        assert type(sent["seq"]) is int and sent["seq"]>0 and isinstance(sent["angle"],(int,float))
        assert not sent.get("boost",False)
        return sent
    def see_control(self,match_id,seat_id,cmd,prior_tick):
        return self.page.wait_for_function(
            """want=>{
                for(const {value} of clanPlayWitness.events){
                  if(value.matchId!==want.match||value.snapshot?.phase!=='active'||value.snapshot.activeTicks<=want.prior)continue;
                  const p=value.snapshot.players.find(p=>p.id===want.seat);
                    if(p?.ack>=want.seq&&Math.abs(Math.atan2(Math.sin(p.turn-want.angle),Math.cos(p.turn-want.angle)))<.02)
                      return {ack:p.ack,x:p.x,y:p.y};
                }
                return false;
            }""",
            arg={"match":match_id,"seat":seat_id,"seq":cmd["seq"],"angle":cmd["angle"],"prior":prior_tick},
            timeout=7000).json_value()


def prepare_challenge(seats):
    capt_a,capt_b,mem_a,mem_b=seats
    create_clan(capt_a.page,capt_a.profile,"Ледяная Команда",LEFT_TAG,touch=True)
    create_clan(capt_b.page,capt_b.profile,"Ночная Команда",RIGHT_TAG)
    invite_clan(capt_a.page,capt_a.profile,mem_a.page,mem_a.profile,LEFT[1],touch=True)
    invite_clan(capt_b.page,capt_b.profile,mem_b.page,mem_b.profile,RIGHT[1])
    for actor in (capt_a,capt_b):
        assert refresh(actor.page,actor.profile,actor.touch)["challenge"] is None
    capt_a.page.bring_to_front()
    capt_a.profile.locator(CREATE+' [name="opponentTag"]').fill(RIGHT_TAG)
    choose(capt_a.profile.locator(CREATE),LEFT)
    proposed=submit(capt_a.page,capt_a.profile,CREATE_SUBMIT,touch=True)["challenge"]
    assert proposed["state"]=="pending"
    challenge_id=proposed["id"]
    assert refresh(capt_b.page,capt_b.profile)["challenge"]["id"]==challenge_id
    choose(capt_b.profile.locator(ACCEPT),RIGHT)
    data=submit(capt_b.page,capt_b.profile,ACCEPT_SUBMIT,suffix="/accept")
    confirmed(capt_b.profile,data,RIGHT,LEFT,LEFT_TAG,challenge_id)
    confirmed(capt_a.profile,refresh(capt_a.page,capt_a.profile,touch=True),LEFT,RIGHT,RIGHT_TAG,challenge_id)
    return challenge_id


def all_waiting(seats,challenge_id,n):
    for actor in seats:
        expected=actor.status()
        assert expected["state"]=="ready_check" and expected["challengeId"]==challenge_id
        assert expected["readyCount"]==n and expected["readyTotal"]==4 and not expected.get("matchId")
        assert not actor.live and actor.page.evaluate("clanPlayWitness.events.every(e=>!e.value.snapshot)")
        expect(actor.loc(CANVAS)).to_be_hidden()


def run(browser,origin):
    with ExitStack() as stack:
        seats=[]
        names=[LEFT[0],RIGHT[0],LEFT[1],RIGHT[1]]
        for width,name in zip((320,1280,1280,1280),names):
            touch=width==320
            seat=Seat(stack.enter_context(profile(browser,origin,width,touch)),origin,name,touch)
            auth(seat.page,seat.profile,name,touch=touch)
            seats.append(seat)
        balances=[wallet(a.page,origin) for a in seats]
        challenge_id=prepare_challenge(seats)
        assert all(not a.posts and not a.other for a in seats)

        for actor in seats:
            actor.home()
        all_waiting(seats,challenge_id,0)
        expect(seats[-1].loc(READY_COUNT)).to_contain_text(re.compile(r"0\s*/\s*4"))
        for index,actor in enumerate(seats[:3],1):
            now=actor.ready()
            assert now["state"]=="ready_check" and now["myReady"] and now["readyCount"]==index
            expect(actor.loc(READY_COUNT)).to_contain_text(re.compile(rf"{index}\s*/\s*4"))
            all_waiting(seats,challenge_id,index)

        seats[3].ready()
        assert all(a.posts[0]==(ROOT+"ready",{"challengeId":challenge_id}) for a in seats)
        try:
            active=[actor.wire("active") for actor in seats]
        except Exception as error:
            diagnostic=[]
            for actor in seats:
                view=actor.status()
                diagnostic.append({"status":view.get("state"),"readyCount":view.get("readyCount"),"checking":view.get("checking"),
                  "streams":actor.live,"ui":actor.loc("#clan-team-play-status").inner_text(),
                  "events":actor.page.evaluate("clanPlayWitness.events.slice(-4).map(e=>[e.kind,e.value.state,e.value.snapshot?.phase,e.value.snapshot?.countdownTicksLeft])")})
            raise AssertionError(diagnostic) from error
        match=active[0]["matchId"]
        assert re.fullmatch(r"clan_[a-f0-9]{64}",match)
        assert all(a["matchId"]==match and a["challengeId"]==challenge_id for a in active)
        assert len({a["seatId"] for a in active})==4
        assert active[0]["team"]==active[2]["team"] and active[1]["team"]==active[3]["team"]
        assert active[0]["team"]!=active[1]["team"]
        roster={a["seatId"]:a["team"] for a in active}
        for actor,view in zip(seats,active):
            expect(actor.loc(CANVAS)).to_be_visible()
            assert any(code==200 and "text/event-stream" in content for code,content in actor.live)
            snapshot=view["snapshot"]
            assert snapshot["mode"]=="clan_scrimmage" and snapshot["arena"]=="night"
            assert {p["id"]:p["team"] for p in snapshot["players"]}==roster
            assert {p["nick"] for p in snapshot["players"]}==set(names)
            assert all(not p.get("bot",False) and not p.get("boost",False) for p in snapshot["players"])
            assert {side["team"] for side in snapshot["teams"]}=={"amber","mint"}
            for selector in TEAM_SCORE:
                expect(actor.loc(selector)).to_be_visible()
        own,other=seats[:2]
        assert own.page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")
        commands=(own.steer(),other.steer())
        assert all(set(c)=={"matchId","seq","angle"} and c["matchId"]==match for c in commands)
        assert own.page.evaluate("clanPlayWitness.touch")==1
        assert other.page.evaluate("clanPlayWitness.keyboard")==1
        for viewer,before in zip(seats,active):
            for command,controller in zip(commands,active[:2]):
                outcome=viewer.see_control(match,controller["seatId"],command,before["snapshot"]["activeTicks"])
                original=next(p for p in before["snapshot"]["players"] if p["id"]==controller["seatId"])
                assert (outcome["x"],outcome["y"])!=(original["x"],original["y"])
        assert [wallet(a.page,origin) for a in seats]==balances
        assert all([path for path,_ in a.posts]==[ROOT+"ready",ROOT+"input"] for a in seats[:2])
        assert all([path for path,_ in a.posts]==[ROOT+"ready"] for a in seats[2:])
        assert all(not a.other for a in seats)


if __name__=="__main__":
    with TemporaryDirectory(prefix="snake-clan-team-browser-") as directory,sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ["CHROMIUM"],
                                   args=["--no-proxy-server","--disable-dev-shm-usage"])
        with app(Path(directory)/"clans.sqlite") as origin:
            run(browser,origin)
        print(json.dumps({"chromium":browser.version,"widths":[320,1280],"contexts":4,
                          "actualSqliteClansAndFrozenChallenge":True,"noMatchBeforeFourthReady":True,
                          "sameTeamMatchAndFourDistinctSeats":True,"trustedTouchAndKeyboardSeenOnAllStreams":True,
                          "noQuickOrWalletHistoryChange":True,"full120SecondTeamResultExercised":False}))
        browser.close()
