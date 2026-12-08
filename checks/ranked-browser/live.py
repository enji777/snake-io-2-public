"""Actual localhost Chromium: begin ranked, steer both seats, same forfeit final."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from run import Actor, DESKTOP, HERE, MOBILE, RANK, assert_fit, join_ranked, line_json, ready


CANVAS = "#ranked-canvas"
ARENA = "#ranked-arena"
FINAL = "#ranked-arena-final"
FINAL_TITLE = "#ranked-arena-final-title"
LEAVE = "#ranked-arena-leave"
LEAVE_ACCEPT = "#ranked-arena-leave-accept"
LEAVE_CANCEL = "#ranked-arena-leave-cancel"
OBSERVE = (HERE / "live-observe.js").read_text()


@contextmanager
def app(db):
    proc = subprocess.Popen(
        ["node", str(HERE / "live-fixture.mjs"), str(db)],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
    )
    try:
        origin = line_json(proc)["origin"]
        assert re.fullmatch(r"http://127\.0\.0\.1:[1-9][0-9]{0,4}",origin)
        def count():
            proc.stdin.write("count\n")
            proc.stdin.flush()
            return line_json(proc)
        yield origin,count
    finally:
        if proc.poll() is None:
            proc.terminate()
        try:
            _, err = proc.communicate(timeout=8)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.communicate()
            raise
        assert proc.returncode == 0,(proc.returncode,err)


class LiveActor(Actor):
    def __init__(self,browser,origin,width):
        self.live_responses=[]
        super().__init__(browser,origin,width)
        self.page.add_init_script(OBSERVE)
        self.page.reload(wait_until="domcontentloaded")
        expect(self.locator("#lobby")).to_be_visible()
    def response(self,reply):
        super().response(reply)
        if reply.request.method=="GET" and urlsplit(reply.url).path==RANK+"live":
            self.live_responses.append((reply.status,reply.headers.get("content-type","")))
    def snapshot(self,phase):
        return self.page.wait_for_function(
            """phase => rankedLiveWitness.events.find(e => e.value.snapshot?.phase === phase)?.value""",
            arg=phase,timeout=12000).json_value()
    def wire_final(self):
        return self.page.wait_for_function(
            """() => rankedLiveWitness.events.find(e=>e.value.result?.ratingAfter!=null
                                     && Number.isInteger(e.value.result?.delta))?.value""",
            timeout=10000).json_value()
    def steer(self):
        self.page.bring_to_front()
        board=self.locator(CANVAS)
        expect(board).to_be_visible()
        with self.page.expect_response(lambda r:r.request.method=="POST" and urlsplit(r.url).path==RANK+"input") as hit:
            if self.touch:
                bounds=board.bounding_box()
                assert bounds and bounds["width"]>0
                board.tap(position={"x":bounds["width"]*.22,"y":bounds["height"]*.13})
            else:
                board.focus()
                board.press("ArrowUp")
        reply=hit.value
        assert reply.ok,(reply.status,reply.text())
        values=reply.request.post_data_json
        assert type(values.get("seq")) is int and values["seq"]>0 and isinstance(values.get("angle"),(int,float))
        assert not values.get("boost",False)
        return values
    def ack(self,match_id,seat,command,minimum_tick):
        return self.page.wait_for_function("""({matchId,seat,seq,angle,minTick}) => {
              for (const {value:v} of rankedLiveWitness.events) {
                if(v.matchId!==matchId || v.snapshot?.phase!=='active' || v.snapshot.activeTicks<=minTick)continue;
                const p=v.snapshot.players.find(p=>p.id===seat);
                if(p?.ack>=seq && Math.abs(Math.atan2(Math.sin(p.turn-angle),Math.cos(p.turn-angle)))<.02)
                  return {tick:v.snapshot.activeTicks,x:p.x,y:p.y,ack:p.ack};
              }
              return false;
            }""",arg={"matchId":match_id,"seat":seat,"seq":command["seq"],"angle":command["angle"],"minTick":minimum_tick},
            timeout=5500).json_value()


@contextmanager
def clients(browser,origin):
    active=[]
    try:
        for width in (320,1280):
            active.append(LiveActor(browser,origin,width))
        yield active
    finally:
        for actor in reversed(active):
            actor.close()


def run(browser,origin,count_receipts):
    with clients(browser,origin) as (mobile,desktop):
        for actor,name in ((mobile,MOBILE),(desktop,DESKTOP)):
            actor.page.bring_to_front()
            expect(actor.locator("#ranked-status")).to_contain_text("Войди")
            actor.signed(name)
            actor.progress(10)
        before=[a.wallet() for a in (mobile,desktop)]
        for actor in (mobile,desktop):
            join_ranked(actor)
        for actor in (mobile,desktop):
            actor.page.bring_to_front()
            expect(actor.locator("#ranked-ready")).to_be_visible()
        proposal=ready(mobile)
        assert count_receipts()=={"started":0,"settled":0}
        ready(desktop,expected=proposal)
        count=[]
        for actor in (mobile,desktop):
            actor.page.bring_to_front()
            count.append(actor.snapshot("countdown"))
        assert all(len(s["snapshot"]["players"])==2 and all(not p.get("bot",False) for p in s["snapshot"]["players"]) for s in count)
        active=[a.snapshot("active") for a in (mobile,desktop)]
        match_id=active[0]["matchId"]
        left,right=[s["seatId"] for s in active]
        assert match_id==active[1]["matchId"] and left!=right
        assert count_receipts()=={"started":1,"settled":0}
        assert all(s["snapshot"]["arena"]=="night" for s in active)
        assert all(any(code==200 and "text/event-stream" in content for code,content in a.live_responses) for a in (mobile,desktop))
        peer_tick=desktop.page.evaluate('rankedLiveWitness.events.filter(e=>e.value.matchId&&e.value.snapshot?.phase==="active").at(-1).value.snapshot.activeTicks')
        mobile.page.bring_to_front()
        mobile.page.reload(wait_until="domcontentloaded")
        resumed=mobile.snapshot("active")
        assert resumed["matchId"]==match_id and resumed["seatId"]==left
        assert resumed["accountId"]==active[0]["accountId"] and resumed["snapshot"]["activeTicks"]>active[0]["snapshot"]["activeTicks"]
        desktop.page.wait_for_function(
            """({matchId,peerTick})=>rankedLiveWitness.events.some(e=>e.value.matchId===matchId&&
            e.value.snapshot?.phase==='active'&&e.value.snapshot.activeTicks>peerTick)""",
            arg={"matchId":match_id,"peerTick":peer_tick},timeout=5000)
        assert count_receipts()=={"started":1,"settled":0}
        active[0]=resumed
        for actor in (mobile,desktop):
            expect(actor.locator(ARENA)).to_be_visible()
            expect(actor.locator(CANVAS)).to_be_visible()
        assert_fit(mobile)

        l_cmd=mobile.steer()
        r_cmd=desktop.steer()
        assert mobile.page.evaluate("rankedLiveWitness.touch") == 1
        assert desktop.page.evaluate("rankedLiveWitness.keyboard") == 1
        for actor,start,left_or_right in zip((mobile,desktop),active,((left,l_cmd),(right,r_cmd))):
            seat,command=left_or_right
            evidence=actor.ack(match_id,seat,command,start["snapshot"]["activeTicks"])
            prior=next(p for p in start["snapshot"]["players"] if p["id"]==seat)
            assert (evidence["x"],evidence["y"])!=(prior["x"],prior["y"])
        # Both captured server frames also observe the other seat's turns.
        mobile.ack(match_id,right,r_cmd,active[0]["snapshot"]["activeTicks"])
        desktop.ack(match_id,left,l_cmd,active[1]["snapshot"]["activeTicks"])

        mobile.press(mobile.locator(LEAVE))
        expect(mobile.locator(LEAVE_CANCEL)).to_be_visible()
        mobile.press(mobile.locator(LEAVE_CANCEL))
        expect(mobile.locator(LEAVE_CANCEL)).to_be_hidden()
        assert all(path!=RANK+"leave" for path,_ in mobile.ranked_posts)
        mobile.press(mobile.locator(LEAVE))
        left_reply=mobile.submit(RANK+"leave",LEAVE_ACCEPT)
        assert left_reply.ok,left_reply.status
        endings=[a.wire_final() for a in (mobile,desktop)]
        assert count_receipts()=={"started":1,"settled":1}
        assert all(f["matchId"]==match_id and f["result"]["cause"]=="forfeit_leave" for f in endings)
        assert endings[0]["result"]["outcome"]!=endings[1]["result"]["outcome"]
        assert [f["result"]["delta"] for f in endings]==[-12,12]
        assert [f["result"]["ratingAfter"] for f in endings]==[988,1012]
        for actor,wire in zip((mobile,desktop),endings):
            expect(actor.locator(FINAL)).to_be_visible()
            expect(actor.locator(FINAL_TITLE)).not_to_be_empty()
            formatted=re.compile(r"1[\s\u00a0\u202f]?012" if wire["result"]["ratingAfter"]==1012 else "988")
            expect(actor.locator(FINAL)).to_contain_text(formatted)
            assert not actor.room_posts
        assert [path for path,_ in mobile.ranked_posts] == [RANK+"enqueue",RANK+"ready",RANK+"input",RANK+"leave"]
        assert [path for path,_ in desktop.ranked_posts] == [RANK+"enqueue",RANK+"ready",RANK+"input"]
        assert [a.wallet() for a in (mobile,desktop)]==before


if __name__=="__main__":
    with TemporaryDirectory(prefix="snake-ranked-live-browser-") as directory,sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ["CHROMIUM"],
                                   args=["--no-proxy-server","--disable-dev-shm-usage"])
        with app(Path(directory)/"accounts.sqlite") as (origin,count_receipts):
            run(browser,origin,count_receipts)
        print(json.dumps({"chromium":browser.version,"widths":[320,1280],"oneRankedMatch":True,
                          "sameCountdownAndLiveSeats":True,"sameSeatAfterReload":True,"peerAdvancedDuringReload":True,
                          "touchAndKeyboardSteeringOnBothStreams":True,
                          "cancelLeaveNoMutation":True,"sharedConfirmedFinal":True,"pairedRatingDelta":[-12,12],
                          "noQuickAdmissionOrWalletHistoryChange":True,"ledger":"fixture, not PostgreSQL"}))
        browser.close()
