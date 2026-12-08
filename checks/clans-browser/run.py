"""Actual Chromium, sandboxed to an isolated loopback game and synthetic data."""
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
CLAN = "/api/account/clan"
NAME = "Ледяные Змеи"
TAG = "ICE25"
SECRET = "local-test-clan-only"
OWNER = "ClanOwnerQA"
MEMBER = "ClanMemberQA"


@contextmanager
def app(db, enabled=True):
    proc = subprocess.Popen(
        ["node", str(HERE / "fixture.mjs"), str(db), "enabled" if enabled else "disabled"],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
    )
    try:
        assert select.select([proc.stdout], [], [], 8)[0], "loopback server did not start"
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


@contextmanager
def profile(browser, origin, width=1280, embedded=False):
    context = browser.new_context(
        viewport={"width": width, "height": 844}, has_touch=embedded,
        is_mobile=embedded, locale="ru-RU", service_workers="block",
    )
    context.route("**/*", lambda route: route.continue_()
                  if route.request.url.startswith(origin + "/") else route.abort())
    page = context.new_page()
    page.set_default_timeout(6000)
    errors, mutations = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda r: mutations.append(urlsplit(r.url).path)
            if r.method == "POST" and urlsplit(r.url).path.startswith(CLAN) else None)
    if embedded:
        page.goto(origin + "/", wait_until="domcontentloaded")
        page.locator("#shell-account-button").tap()
        ui = page.frame_locator("#shell-profile-frame")
    else:
        page.goto(origin + "/profile", wait_until="domcontentloaded")
        ui = page
    try:
        expect(ui.locator("#auth")).to_be_visible()
        yield page, ui, mutations
        assert not errors, errors
    finally:
        context.close()


def native(locator, touch):
    locator.tap() if touch else locator.click()


def auth(page, ui, name, touch=False, register=True):
    page.bring_to_front()
    action = "register" if register else "login"
    ui.locator("#auth [name=username]").fill(name)
    ui.locator("#auth [name=password]").fill(SECRET)
    with page.expect_response(lambda r: r.request.method == "POST"
                              and urlsplit(r.url).path == "/api/account/" + action) as response:
        native(ui.locator(f"#auth button[value={action}]"), touch)
    assert response.value.status == (201 if register else 200)
    expect(ui.locator("#nick")).to_have_text(name)


def mutate(page, locator, suffix="", touch=False, status=200):
    page.bring_to_front()
    with page.expect_response(lambda r: r.request.method == "POST"
                              and urlsplit(r.url).path == CLAN + suffix) as hit:
        native(locator, touch)
    assert hit.value.status == status, (suffix, hit.value.status, hit.value.text())
    return hit.value.json()


def wallet(page, origin):
    response = page.request.get(origin + "/api/account/me")
    assert response.ok
    answer = response.json()
    return answer["balance"], answer["recentMatches"]


def check_width(panel):
    assert panel.evaluate("""el => {
      const doc=el.ownerDocument, w=doc.documentElement.clientWidth;
      return w<=320 && doc.documentElement.scrollWidth <= w+1;
    }""")


def enter_clan(browser, origin):
    with profile(browser, origin, 320, True) as (own, left, own_mutations), \
         profile(browser, origin) as (peer, right, peer_mutations):
        expect(left.locator("#clans")).to_be_hidden()
        expect(right.locator("#clans")).to_be_hidden()
        auth(own, left, OWNER, touch=True)
        auth(peer, right, MEMBER)
        left_wallet, right_wallet = wallet(own, origin), wallet(peer, origin)
        form = left.locator("#clan-create")
        expect(form).to_be_visible()
        expect(right.locator("#clan-create")).to_be_visible()
        check_width(left.locator("#clans"))
        form.locator("[name=name]").fill(NAME)
        form.locator("[name=tag]").fill(TAG)
        created = mutate(own, form.locator("[type=submit]"), touch=True, status=201)
        assert created["clan"]["role"] == "owner"
        assert created["clan"]["members"] == [{"name": OWNER, "role": "owner"}]
        expect(left.locator("#clan-name")).to_contain_text(NAME)
        expect(left.locator("#clan-members")).to_contain_text(OWNER)
        expect(left.locator("#clan-leave")).to_be_hidden()
        invite = left.locator("#clan-invite")
        expect(invite).to_be_visible()
        invite.locator("[name=username]").fill(MEMBER)
        assert mutate(own, invite.locator("[type=submit]"), "/invite", touch=True)["clan"]["role"] == "owner"
        expect(right.locator("#clan-invitations [data-clan-accept]")).to_have_count(0)
        peer.bring_to_front()
        right.locator("#clan-refresh").click()
        invitations = right.locator("#clan-invitations")
        expect(invitations).to_contain_text(NAME)
        joined = mutate(peer, invitations.locator("[data-clan-accept]"), "/accept")
        assert joined["clan"]["role"] == "member"
        assert len(joined["clan"]["members"]) == 2 and joined["invites"] == []
        expect(right.locator("#clan-members")).to_contain_text(OWNER)
        expect(right.locator("#clan-members")).to_contain_text(MEMBER)
        expect(right.locator("#clan-invite")).to_be_hidden()
        expect(right.locator("#clan-leave")).to_be_visible()
        own.bring_to_front()
        left.locator("#clan-refresh").tap()
        expect(left.locator("#clan-members")).to_contain_text(MEMBER)
        check_width(left.locator("#clans"))
        assert own_mutations == [CLAN, CLAN + "/invite"]
        assert peer_mutations == [CLAN + "/accept"]
        assert wallet(own, origin) == left_wallet and wallet(peer, origin) == right_wallet
        return left_wallet, right_wallet


def check_disabled(browser, origin, expected_wallet):
    with profile(browser, origin) as (page, ui, seen):
        auth(page, ui, OWNER, register=False)
        expect(ui.locator("#clans")).to_have_count(0)
        assert page.request.get(origin + CLAN).status == 404
        assert not seen and wallet(page, origin) == expected_wallet


def leave_after_restart(browser, origin, wallets):
    with profile(browser, origin, 320, True) as (own, left, own_mutations), \
         profile(browser, origin) as (peer, right, peer_mutations):
        auth(own, left, OWNER, touch=True, register=False)
        auth(peer, right, MEMBER, register=False)
        expect(left.locator("#clan-name")).to_contain_text(NAME)
        expect(left.locator("#clan-members")).to_contain_text(MEMBER)
        expect(right.locator("#clan-name")).to_contain_text(NAME)
        expect(right.locator("#clan-members")).to_contain_text(OWNER)
        peer.bring_to_front()
        right.locator("#clan-leave").click()
        expect(right.locator("#clan-leave-dialog")).to_be_visible()
        assert peer_mutations == []
        left_clan = mutate(peer, right.locator("#clan-leave-accept"), "/leave")
        assert left_clan["clan"] is None
        expect(right.locator("#clan-create")).to_be_visible()
        own.bring_to_front()
        left.locator("#clan-refresh").tap()
        expect(left.locator("#clan-members")).not_to_contain_text(MEMBER)
        expect(left.locator("#clan-members")).to_contain_text(OWNER)
        assert own_mutations == [] and peer_mutations == [CLAN + "/leave"]
        assert (wallet(own, origin), wallet(peer, origin)) == wallets


if __name__ == "__main__":
    with TemporaryDirectory(prefix="snake-clans-qa-") as directory, sync_playwright() as pw:
        db = Path(directory) / "accounts.sqlite"
        browser = pw.chromium.launch(executable_path=os.environ["CHROMIUM"],
                                     args=["--no-proxy-server", "--disable-dev-shm-usage"])
        with app(db) as origin:
            wallets = enter_clan(browser, origin)
        with app(db, enabled=False) as origin:
            check_disabled(browser, origin, wallets[0])
        with app(db) as origin:
            leave_after_restart(browser, origin, wallets)
        print(json.dumps({"chromium": browser.version, "widths": [320, 1280], "disabledFlagNoClanUiOrEndpoint": True,
                          "createInviteAcceptRosterAndLeave": True, "roleSeparation": True,
                          "restartPersistence": True, "walletUnchanged": True, "oneExplicitPostPerAction": True}))
        browser.close()
