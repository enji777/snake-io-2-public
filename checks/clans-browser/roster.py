"""Actual loopback Chromium proof for clan roster governance."""
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from run import CLAN, MEMBER, NAME, OWNER, TAG, app, auth, check_width, mutate, native, profile, wallet


REMOVABLE = "ClanExtraQA"
DIALOG = "#clan-roster-confirm"
CONFIRM = "#clan-roster-accept"
CANCEL = "#clan-roster-cancel"


def control(ui, action, name):
    return ui.locator(f'[data-clan-{action}="{name}"]')


def refresh(page, ui, touch=False):
    page.bring_to_front()
    with page.expect_response(lambda r: r.request.method == "GET" and r.url.endswith(CLAN)) as hit:
        native(ui.locator("#clan-refresh"), touch)
    assert hit.value.ok
    return hit.value.json()


def invite_and_accept(own, left, guest, panel, name):
    own.bring_to_front()
    form = left.locator("#clan-invite")
    form.locator("[name=username]").fill(name)
    mutate(own, form.locator("[type=submit]"), "/invite", touch=True)
    refresh(guest, panel)
    invitation = panel.locator("#clan-invitations [data-clan-accept]")
    expect(invitation).to_have_count(1)
    accepted = mutate(guest, invitation, "/accept")
    assert accepted["clan"]["role"] == "member"


def verify_roster(browser, origin):
    with profile(browser, origin, 320, True) as (own, left, owner_posts), \
         profile(browser, origin) as (peer, right, member_posts), \
         profile(browser, origin) as (extra, panel, extra_posts):
        auth(own, left, OWNER, touch=True)
        auth(peer, right, MEMBER)
        auth(extra, panel, REMOVABLE)
        wallets = [wallet(page, origin) for page in (own, peer, extra)]
        own.bring_to_front()
        create = left.locator("#clan-create")
        create.locator("[name=name]").fill(NAME)
        create.locator("[name=tag]").fill(TAG)
        mutate(own, create.locator("[type=submit]"), touch=True, status=201)
        invite_and_accept(own, left, peer, right, MEMBER)
        invite_and_accept(own, left, extra, panel, REMOVABLE)
        refresh(own, left, touch=True)
        expect(left.locator("#clan-members li")).to_have_count(3)
        expect(right.locator("[data-clan-transfer], [data-clan-remove]")).to_have_count(0)
        expect(control(left, "transfer", OWNER)).to_have_count(0)
        expect(control(left, "remove", OWNER)).to_have_count(0)
        check_width(left.locator("#clans"))
        expected_owner_posts = [CLAN, CLAN + "/invite", CLAN + "/invite"]
        assert owner_posts == expected_owner_posts
        expect(control(left, "transfer", MEMBER)).to_be_visible()
        control(left, "transfer", MEMBER).tap()
        expect(left.locator(DIALOG)).to_be_visible()
        expect(left.locator(DIALOG)).to_contain_text(MEMBER)
        assert owner_posts == expected_owner_posts
        left.locator(CANCEL).tap()
        expect(left.locator(DIALOG)).to_be_hidden()
        expect(control(left, "transfer", MEMBER)).to_be_focused()
        assert owner_posts == expected_owner_posts
        expect(left.locator("#clan-invite")).to_be_visible()
        control(left, "transfer", MEMBER).tap()
        transferred = mutate(own, left.locator(CONFIRM), "/transfer", touch=True)
        assert transferred["clan"]["role"] == "member"
        assert {m["name"]: m["role"] for m in transferred["clan"]["members"]} == {
            OWNER: "member", MEMBER: "owner", REMOVABLE: "member"
        }
        expect(left.locator(DIALOG)).to_be_hidden()
        expect(left.locator("#clan-members")).to_contain_text(OWNER)
        expect(left.locator("#clan-invite")).to_be_hidden()
        expect(left.locator("[data-clan-transfer], [data-clan-remove]")).to_have_count(0)
        expect(left.locator("#clan-leave")).to_be_visible()
        assert owner_posts == expected_owner_posts + [CLAN + "/transfer"]

        assert refresh(peer, right)["clan"]["role"] == "owner"
        expect(right.locator("#clan-invite")).to_be_visible()
        expect(right.locator("#clan-leave")).to_be_hidden()
        expect(control(right, "remove", MEMBER)).to_have_count(0)
        control(right, "remove", REMOVABLE).click()
        expect(right.locator(DIALOG)).to_be_visible()
        expect(right.locator(DIALOG)).to_contain_text(REMOVABLE)
        assert member_posts == [CLAN + "/accept"]
        right.locator(CANCEL).click()
        expect(right.locator(DIALOG)).to_be_hidden()
        expect(control(right, "remove", REMOVABLE)).to_be_focused()
        assert member_posts == [CLAN + "/accept"]
        expect(right.locator("#clan-members")).to_contain_text(REMOVABLE)
        control(right, "remove", REMOVABLE).click()
        remaining = mutate(peer, right.locator(CONFIRM), "/remove")
        assert remaining["clan"]["role"] == "owner"
        assert {m["name"]: m["role"] for m in remaining["clan"]["members"]} == {
            OWNER: "member", MEMBER: "owner"
        }
        expect(right.locator(DIALOG)).to_be_hidden()
        expect(right.locator("#clan-members")).not_to_contain_text(REMOVABLE)
        assert member_posts == [CLAN + "/accept", CLAN + "/remove"]
        removed = refresh(extra, panel)
        assert removed["clan"] is None and removed["invites"] == []
        expect(panel.locator("#clan-create")).to_be_visible()
        assert extra_posts == [CLAN + "/accept"]
        assert [wallet(page, origin) for page in (own, peer, extra)] == wallets
        return wallets


def after_restart(browser, origin, wallets):
    for index, name in enumerate((OWNER, MEMBER, REMOVABLE)):
        with profile(browser, origin) as (page, ui, posts):
            auth(page, ui, name, register=False)
            expect(ui.locator("#clans")).to_be_visible()
            outcome = refresh(page, ui)["clan"]
            if name == REMOVABLE:
                assert outcome is None
            else:
                assert outcome["role"] == ("owner" if name == MEMBER else "member")
                assert {m["name"] for m in outcome["members"]} == {OWNER, MEMBER}
            assert wallet(page, origin) == wallets[index] and not posts


if __name__ == "__main__":
    with TemporaryDirectory(prefix="snake-roster-qa-") as directory, sync_playwright() as pw:
        db = Path(directory) / "accounts.sqlite"
        browser = pw.chromium.launch(executable_path=os.environ["CHROMIUM"],
                                     args=["--no-proxy-server", "--disable-dev-shm-usage"])
        with app(db) as origin:
            wallets = verify_roster(browser, origin)
        with app(db) as origin:
            after_restart(browser, origin, wallets)
        print(json.dumps({"chromium": browser.version, "widths": [320, 1280], "accounts": 3,
                          "cancelBothNoPostAndRestoresFocus": True, "transferAndRemovalOneConfirmedPostEach": True,
                          "formerOwnerStillInClanNotInControl": True, "newOwnerInControl": True,
                          "removedMemberOutAfterRefresh": True,
                          "governancePersistsAfterRestart": True, "walletsAndHistoryUnchanged": True}))
        browser.close()
