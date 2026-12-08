#!/usr/bin/env python3
"""Real Chromium QA: current bundle with legacy omission and incompatible protocol scenarios."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import select
import subprocess
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright, expect

REFRESH_HINT = "Эта версия игры устарела. Обнови страницу вручную."
ADMISSION_HEADER = "x-snake-protocol"
ROOM = re.compile(r'^/room/[A-HJ-NP-Z2-9]{6}/(start-round|input|stream|heartbeat|resume|leave|respawn)$')
GRAPH = {
    "/style.css": "online/public/style.css",
    "/client.js": "online/public/client.js",
    "/motion.js": "online/public/motion.js",
    "/visual.js": "online/public/visual.js",
    "/recovery.js": "online/public/recovery.js",
    "/skins.js": "online/public/skins.js",
    "/peer-timeline.js": "online/public/peer-timeline.js",
    "/audio.js": "online/public/audio.js",
    "/audio-events.js": "online/public/audio-events.js",
    "/shell.js": "unified/shell.js",
    "/shell.css": "unified/shell.css",
}
HTML_CSP = ("default-src 'none'; script-src 'self'; style-src 'self'; "
            "connect-src 'self'; img-src 'self' data:; frame-src 'self'; "
            "frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
PAGE_JS = ("const {pathToFileURL}=await import('node:url');"
           "const {makeGamePage}=await import(pathToFileURL(process.argv[1]).href);"
           "process.stdout.write(makeGamePage());")

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("product_root", type=Path)
parser.add_argument("verified_predecessor_root", type=Path)
parser.add_argument("--slot-approved", action="store_true")
args = parser.parse_args()
if not args.slot_approved:
    parser.error("Arrange the shared local Chromium slot before starting.")
root = args.product_root.resolve(strict=True)
old_root=args.verified_predecessor_root.resolve(strict=True)
fixture = Path(__file__).with_name("serve.mjs")
digest = lambda b: hashlib.sha256(b).hexdigest()


def game_html(where):
    return subprocess.check_output(
        ["node", "--input-type=module", "-e", PAGE_JS, str(where / "unified/page.mjs")],
        timeout=7,
    )


def game_graph(where):
    return {"/": game_html(where), **{url: (where / p).read_bytes() for url, p in GRAPH.items()}}


def assert_origin(origin):
    p = urlparse(origin)
    assert p.scheme == "http" and p.hostname == "127.0.0.1" and p.port
    assert not p.username and not p.password and not p.path and not p.query


def content_type(path):
    if path == "/":
        return "text/html; charset=utf-8"
    return "text/css; charset=utf-8" if path.endswith(".css") else "text/javascript; charset=utf-8"


def request_kind(req):
    path = urlparse(req.url).path
    if req.method == "POST" and path == "/room":
        return "join"
    m = ROOM.fullmatch(path)
    if m and req.method == ("GET" if m[1] == "stream" else "POST"):
        return m[1]
    return None


class Actor:
    def __init__(self, browser, origin, graph, is_legacy, omit_marker):
        self.origin = origin
        self.graph = graph
        self.is_legacy = is_legacy
        self.omit_marker = omit_marker
        self.fault = set()
        self.pause_next_round = False
        self.requests = []
        self.assets = {}
        self.fulfilled = []
        self.errors = []
        self.navigations = 0
        self.context = browser.new_context(viewport={"width": 1280, "height": 820}, service_workers="block")
        self.page = self.context.new_page()
        self.page.on("pageerror", lambda exc: self.errors.append(type(exc).__name__))
        self.page.on("response", self._response)
        self.page.on("framenavigated", self._navigate)
        self.page.route("**/*", self._route)

    def _navigate(self, frame):
        if frame == self.page.main_frame:
            self.navigations += 1

    def _response(self, res):
        p = urlparse(res.url)
        if res.request.method == "GET" and not p.query and p.path in self.graph:
            self.assets.setdefault(p.path, []).append(res)

    def _route(self, route):
        req = route.request
        if not req.url.startswith(self.origin + "/"):
            route.abort()
            return
        p = urlparse(req.url)
        p = urlparse(req.url)
        if self.is_legacy and req.method == "GET" and not p.query and p.path in self.graph:
            headers = {"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}
            if p.path == "/": headers["Content-Security-Policy"] = HTML_CSP
            self.fulfilled.append(p.path)
            route.fulfill(status=200,headers=headers,content_type=content_type(p.path),body=self.graph[p.path])
            return
        kind = request_kind(req)
        if kind is not None:
            marker = None if self.is_legacy and self.omit_marker else req.headers.get(ADMISSION_HEADER)
            override = kind in self.fault
            self.requests.append({"route": kind, "browserMarker": marker, "fixtureOverride": override})
            if kind == "start-round" and self.pause_next_round:
                self.pause_next_round = False
                route.fulfill(status=503,content_type="application/json",body='{"error":"server_draining"}')
                return
            if self.is_legacy and self.omit_marker and kind in ("join","start-round"):
                # Simulate the legacy wire marker contract, not historical client code.
                route.continue_(headers={k:v for k,v in req.headers.items() if k != ADMISSION_HEADER})
                return
            if override:
                self.fault.remove(kind)
                # Same literal loopback origin, intentionally malformed-version
                # simulation. Does not read or print headers/cookies/credentials.
                route.continue_(headers={**req.headers, ADMISSION_HEADER: "99"})
                return
        route.continue_()

    def open(self, name):
        p = self.page
        assert p.goto(self.origin + "/", wait_until="load", timeout=10000).status == 200
        expect(p.locator("#lobby")).to_be_visible(timeout=5000)
        p.locator("#room-mode").select_option("timed")
        p.locator("[name=nick]").fill(name)
        assert set(self.assets) == set(self.graph), sorted(self.assets)
        for path, responses in self.assets.items():
            assert len(responses) == 1 and responses[0].status == 200
            assert digest(responses[0].body()) == digest(self.graph[path]), path
        assert sorted(self.fulfilled)==(sorted(self.graph) if self.is_legacy else [])

    def locator(self):
        return self.page.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1'))")

    def snapshot(self):
        # Ephemeral guest fixtures only. Compare exact state in-process; do not print.
        return (self.locator(), self.context.cookies(self.origin), self.navigations)

    def join(self, expected_status=201):
        p = self.page
        with p.expect_response(lambda r: request_kind(r.request) == "join", timeout=8000) as response:
            p.locator("#submit").click()
        r = response.value
        assert r.status == expected_status, r.status
        if expected_status == 201:
            expect(p.locator("#status")).to_have_text("В сети", timeout=7000)
        else:
            assert r.json() == {"error": "client_upgrade_required"}
            assert all(h["name"].lower() != "set-cookie" for h in r.headers_array())
        return r.json()

    def start(self, expected_status=200):
        p = self.page
        with p.expect_response(lambda r: request_kind(r.request) == "start-round", timeout=8000) as response:
            p.locator("#round-start").click()
        r = response.value
        assert r.status == expected_status, r.status
        if expected_status == 409:
            assert r.json() == {"error": "client_upgrade_required"}
            assert all(h["name"].lower() != "set-cookie" for h in r.headers_array())
        return r.json()

    def final(self):
        expect(self.page.locator("#round-results")).to_be_visible(timeout=14000)
        return [" ".join(x.replace(" (ты)", "").split()) for x in self.page.locator("#round-results li").all_text_contents()]

    def audit_markers(self):
        unexpected = [r for r in self.requests if r["route"] not in ("join", "start-round") and r["browserMarker"] is not None]
        assert not unexpected, unexpected
        for r in self.requests:
            if r["route"] in ("join", "start-round"):
                assert r["browserMarker"] == (None if self.is_legacy and self.omit_marker else "1"), r
        for kind in ("leave", "resume"):
            assert self.count(kind) == 0
        assert self.count("stream") == 1
        assert self.navigations == 1
        assert not self.errors, self.errors
        return {kind: self.count(kind) for kind in ("join", "start-round", "stream", "resume", "leave")}

    def count(self, kind):
        return sum(1 for r in self.requests if r["route"] == kind)


def expected_rejection(actor, kind):
    before = actor.snapshot()
    requests_before = len(actor.requests)
    actor.fault.add(kind)
    if kind == "join":
        draft = actor.page.locator("[name=nick]").input_value()
        actor.join(409)
        expect(actor.page.locator("#lobby-status")).to_have_text(REFRESH_HINT)
        expect(actor.page.locator("#lobby")).to_be_visible()
        expect(actor.page.locator("#game")).to_be_hidden()
        expect(actor.page.locator("[name=nick]")).to_have_value(draft)
        expect(actor.page.locator("#submit")).to_be_enabled()
    else:
        actor.start(409)
        expect(actor.page.locator("#status")).to_have_text(REFRESH_HINT)
        expect(actor.page.locator("#round-start")).to_have_text("Начать раунд")
        expect(actor.page.locator("#round-start")).to_be_enabled()
        expect(actor.page.locator("#round-results")).to_be_hidden()
    actor.page.wait_for_timeout(550)
    assert actor.snapshot() == before, "the failed request changed navigation, locator or cookies"
    # Heartbeats can continue in a retained seat. Reject all unsolicited
    # admission, start, stream/recovery or leave actions, not normal liveness.
    tail = [x for x in actor.requests[requests_before:] if x["route"] != "heartbeat"]
    assert tail == [{"route": kind, "browserMarker": "1", "fixtureOverride": True}], tail
    assert not actor.fault


def mixed_case(browser, origin, current, predecessor, legacy_host, omit_marker):
    host_graph, peer_graph = (predecessor, current) if legacy_host else (current, predecessor)
    host = Actor(browser, origin, host_graph, legacy_host, omit_marker)
    peer = Actor(browser, origin, peer_graph, not legacy_host, omit_marker)
    try:
        host.open("QA Protocol Host")
        peer.open("QA Protocol Peer")
        if not legacy_host:
            expected_rejection(host, "join")
        hp = host.join()
        assert hp["mode"] == "timed" and not hp["training"] and "quick" not in hp
        first = host.locator()
        peer.page.locator("#friend-code").fill(first["room"])
        pp = peer.join()
        second = peer.locator()
        assert pp["mode"] == "timed" and first["room"] == second["room"] and first["id"] != second["id"]
        if not legacy_host:
            expected_rejection(host, "start-round")
            expect(peer.page.locator("#round-results")).to_be_hidden()
            previous=host.snapshot()
            host.pause_next_round=True
            assert host.start(503)=={"error":"server_draining"}
            expect(host.page.locator("#status")).to_have_text("Сервер завершает текущие матчи. Новые раунды пока недоступны.")
            expect(host.page.locator("#round-results")).to_be_hidden()
            expect(peer.page.locator("#round-results")).to_be_hidden()
            assert host.snapshot()==previous
        started = host.start()
        assert started["ok"] and started["round"]["number"] == 1
        if not legacy_host:
            expect(host.page.locator("#status")).to_have_text("В сети", timeout=3500)
        a, b = host.final(), peer.final()
        assert len(a) == 2 and a == b
        assert host.locator() == first and peer.locator() == second
        a_counts, b_counts = host.audit_markers(), peer.audit_markers()
        assert a_counts["join"] == (1 if legacy_host else 2) and b_counts["join"] == 1
        assert a_counts["start-round"] == (1 if legacy_host else 3) and b_counts["start-round"] == 0
        return {
            "host": "legacy" if legacy_host else "current", "exactVisibleFinal": True,
            "simulatesLegacyMarkerOmission":omit_marker,
            "originalSeats": True, "firstAcceptedRound": 1,
            "unsupportedJoinAndStartRefusedWithManualRefreshHint": not legacy_host,
            "transientMaintenanceHintClearedOnExplicitAcceptedStart": not legacy_host,
            "hostRequests": a_counts, "peerRequests": b_counts,
        }
    finally:
        try:
            host.context.close()
        finally:
            peer.context.close()


current = game_graph(root)
predecessor = game_graph(old_root)
assert digest(predecessor["/client.js"])=="809545d769ef77db8ade721c39c6a732fd41d958bece6fb28bdf2f4331d4bb45"
assert current["/client.js"] != predecessor["/client.js"]

server = subprocess.Popen(["node", str(fixture), str(root)], cwd=root, stdout=subprocess.PIPE, text=True)
try:
    if not select.select([server.stdout], [], [], 12)[0]:
        raise AssertionError("disposable app did not announce readiness")
    origin = json.loads(server.stdout.readline())["origin"]
    assert_origin(origin)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            executable_path=os.environ.get("CHROMIUM_PATH"),
            args=["--disable-dev-shm-usage", "--disable-background-networking", "--no-proxy-server"],
        )
        try:
            outcomes = [mixed_case(browser, origin, current, predecessor, legacy_host, omit_marker) for legacy_host,omit_marker in ((True,False),(False,False),(True,True))]
            print(json.dumps({
                "chromium": browser.version, "oldClientBinaryReplayed":True,
                "immutableGameplayGraphsSHA256": {
                    label: {path: digest(data) for path, data in graph.items()}
                    for label, graph in (("current", current),("verifiedLocalPredecessor",predecessor))
                },
                "sharedBackendSHA256": {
                    rel: digest((root / rel).read_bytes()) for rel in ("server.mjs", "online/server.mjs")
                },
                "cases": outcomes,
                "scope": "disposable current + verified prior local gameplay graph; loopback Chromium and one separate omitted-marker simulation; not exact deployed predecessor, cache rollout, payment or WAN",
            }, ensure_ascii=False), flush=True)
        finally:
            browser.close()
finally:
    server.terminate()
    try:
        assert server.wait(timeout=9) == 0, "disposable app stop failed"
    except subprocess.TimeoutExpired:
        server.kill()
        server.wait(timeout=3)
        raise AssertionError("disposable app stop exceeded deadline")
