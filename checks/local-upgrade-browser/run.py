"""Normal local-owned user flow through a durable launcher restart."""
import contextlib
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import secrets
import select
import signal
import shutil
import socket
import subprocess
import sys
import tempfile
import time

if len(sys.argv)!=3 or sys.argv[1]!="--owned-local-upgrade":
    print("SKIP: pass --owned-local-upgrade and the extracted earlier project root")
    sys.exit(0)

from playwright.sync_api import sync_playwright, expect

BASE = Path(__file__).resolve().parents[2]
PRIOR = Path(sys.argv[2]).resolve()
CHROMIUM = os.environ.get(
    "CHROMIUM_PATH", "/tmp/snake-one-deb/root/usr/lib/chromium/chromium-headless-shell"
)
HOST = "127.0.0.1"
STAGE = "manifest-copy"


def interrupted(signum, _frame):
    raise RuntimeError("local_fixture_timeout")


def copy_verified(src, out):
    manifest = src / "CHECKSUMS.sha256"
    files = set()
    for line in manifest.read_text(encoding="utf-8").splitlines():
        digest, raw = line.split("  ", 1)
        assert re.fullmatch(r"[a-f0-9]{64}", digest)
        relative = PurePosixPath(raw)
        assert not relative.is_absolute() and ".." not in relative.parts and relative.parts
        assert not set(relative.parts) & {"data", ".git", "node_modules", "__pycache__"}
        assert all(not part.startswith(".env") for part in relative.parts)
        assert relative not in files
        files.add(relative)
        source = src / relative
        assert source.is_file() and not source.is_symlink() and source.resolve().is_relative_to(src)
        blob = source.read_bytes()
        assert hashlib.sha256(blob).hexdigest() == digest
        target = out / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(blob)
    assert PurePosixPath("launcher.mjs") in files and not (out / "data").exists()


def find_free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as temp:
        temp.bind((HOST, 0))
        return temp.getsockname()[1]


def listener_is_gone(port):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.settimeout(1)
        with contextlib.suppress(ConnectionRefusedError):
            probe.connect((HOST, port))
            raise AssertionError("owned_launcher_port_not_released")


@contextlib.contextmanager
def launcher(app, port):
    origin = f"http://{HOST}:{port}"
    child = subprocess.Popen(
        ["node", str(app / "launcher.mjs")],
        cwd=app.parent,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        env={
            "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
            "TZ": "UTC", "PORT": str(port), "SNAKE_NO_OPEN": "1",
        },
    )
    try:
        until = time.monotonic() + 8
        data = b""
        ready = ("Змейка.io готова: " + origin + "/").encode("utf-8")
        while ready not in data:
            remaining = max(0, until - time.monotonic())
            assert select.select([child.stdout], [], [], remaining)[0]
            block = os.read(child.stdout.fileno(), 4096)
            assert block and len(data) < 32768
            data += block
        yield origin
    finally:
        if child.poll() is None:
            child.terminate()
            try:
                child.wait(timeout=7)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait(timeout=2)
                raise
        child.stdout.close()
        assert child.returncode == 0
        listener_is_gone(port)


@contextlib.contextmanager
def actor(browser, origin, width):
    context = browser.new_context(viewport={"width": width, "height": 844}, has_touch=width < 500,
                                  is_mobile=width < 500, accept_downloads=True)
    page = context.new_page()
    faults = []
    page.on("pageerror", lambda _: faults.append(True))
    def request_gate(route):
        if route.request.url.startswith(origin + "/"):
            route.continue_()
        else:
            route.abort()
    context.route("**/*", request_gate)
    try:
        yield page
        assert not faults
    finally:
        context.close()


def enter_profile(page, origin, embedded):
    if not embedded:
        page.goto(origin + "/profile", wait_until="domcontentloaded")
        return page
    page.goto(origin + "/", wait_until="domcontentloaded")
    page.locator("#shell-account-button").click()
    return page.frame_locator("#shell-profile-frame")


def authorize(profile, account, action):
    auth = profile.locator("#auth")
    expect(auth).to_be_visible(timeout=7000)
    auth.locator("[name=username]").fill(account["name"])
    auth.locator("[name=password]").fill(account["password"])
    auth.locator(f"button[value={action}]").click()
    expect(profile.locator("#profile")).to_be_visible(timeout=7000)
    expect(profile.locator("#nick")).to_have_text(account["name"])


def balance_panel(profile, coins):
    expect(profile.locator("#balance")).to_have_text(f"Игровые монеты: {coins}", timeout=9000)


def buy(profile, account):
    balance_panel(profile, 100)
    action = profile.locator(f"#items button[data-item-id={account['item']}]")
    action.click()
    profile.locator("#shop-accept").click()
    expect(action).to_have_text("Выбрать")
    balance_panel(profile, 100 - account["price"])
    action.click()
    expect(action).to_have_text("Выбран")
    expect(profile.locator("#equipped")).to_have_text("Текущий облик: " + account["label"])


def match(first, second, origin):
    for page in [first, second]:
        page.goto(origin + "/", wait_until="domcontentloaded")
        expect(page.locator("#lobby")).to_be_visible()
    expect(first.locator("#room-mode")).to_have_value("timed")
    first.locator("#submit").click()
    expect(first.locator("#room-code")).to_have_text(re.compile(r"^[A-HJ-NP-Z2-9]{6}$"))
    second.locator("[name=room]").fill(first.locator("#room-code").inner_text())
    second.locator("#submit").click()
    for page in [first, second]:
        expect(page.locator("#status")).to_have_text("В сети", timeout=8000)
    first.locator("#round-start").click()
    for page in [first, second]:
        expect(page.locator("#round-clock")).to_have_text(re.compile(r"^\d+:\d\d$"), timeout=8500)
    for page in [first, second]:
        expect(page.locator("#round-results li")).to_have_count(2, timeout=70000)
    ranking = lambda page: [line.replace(" (ты)", "") for line in
                             page.locator("#round-results li").all_text_contents()]
    assert ranking(first) == ranking(second)
    for page in [first, second]:
        page.locator("#leave").click()
        expect(page.locator("#lobby")).to_be_visible(timeout=6000)


def verify_profile(profile, account):
    balance_panel(profile, 110 - account["price"])
    expect(profile.locator("#equipped")).to_have_text("Текущий облик: " + account["label"])
    expect(profile.locator("#matches li")).to_have_count(1)
    expect(profile.locator("#matches li").first).to_contain_text("+10")


def run():
    global STAGE
    specs = [
        {"name": "ExportPersistFirst", "item": "mint", "label": "Мята", "price": 60},
        {"name": "ExportPersistSecond", "item": "sunset", "label": "Закат", "price": 100},
    ]
    for spec in specs:
        spec["password"] = secrets.token_urlsafe(27)
    with tempfile.TemporaryDirectory(prefix="snake-export-persistence-owned-") as work:
        root = Path(work)
        app = root / "prior"
        upgraded = root / "upgrade"
        rollback = root / "rollback"
        copy_verified(PRIOR, app)
        copy_verified(BASE, upgraded)
        copy_verified(PRIOR, rollback)
        port = find_free_port()
        with sync_playwright() as pw:
            # Browser uses no proxy, and the per-context gate allows only the owned loopback.
            browser = pw.chromium.launch(executable_path=CHROMIUM, downloads_path=str(root / "downloads"),
                                          args=["--no-proxy-server"])
            try:
                STAGE = "create-and-buy"
                with launcher(app, port) as origin:
                    with actor(browser, origin, 1280) as first, actor(browser, origin, 390) as second:
                        for page, account in zip([first, second], specs):
                            profile = enter_profile(page, origin, False)
                            authorize(profile, account, "register")
                            buy(profile, account)
                        STAGE = "standard-timed-round"
                        match(first, second, origin)
                        STAGE = "state-before-shutdown"
                        for page, account in zip([first, second], specs):
                            verify_profile(enter_profile(page, origin, False), account)
                STAGE = "persistent-database"
                assert (app / "data" / "snake-accounts.sqlite").is_file()
                # Sequential, clean copies of a stopped disposable database and
                # all its companion files; no copying from an active instance.
                assert not any(p.is_symlink() for p in (app / "data").rglob("*"))
                shutil.copytree(app/"data",upgraded/"data")
                STAGE = "upgraded-login-and-readback"
                with launcher(upgraded, port) as origin:
                    # Each actor is a wholly fresh browser context with no prior cookie.
                    with actor(browser, origin, 1280) as first, actor(browser, origin, 390) as second:
                        for index, page in enumerate([first, second]):
                            account, other = specs[index], specs[1-index]
                            profile = enter_profile(page, origin, embedded=index == 1)
                            authorize(profile, account, "login")
                            verify_profile(profile, account)
                assert not any(p.is_symlink() for p in (upgraded / "data").rglob("*"))
                shutil.copytree(upgraded/"data",rollback/"data")
                STAGE = "rollback-login-and-readback"
                with launcher(rollback,port) as origin:
                    with actor(browser, origin, 1280) as first, actor(browser, origin, 390) as second:
                        for index,page in enumerate([first,second]):
                            account=specs[index]
                            profile=enter_profile(page,origin,embedded=index==1)
                            authorize(profile,account,"login")
                            verify_profile(profile,account)
            finally:
                browser.close()
    return {"scope": "owned loopback SQLite clean portable upgrade and rollback; actual Chromium",
            "switchedBetweenTwoVerifiedSourceVersions": True,
            "rolledBackWithDatabaseCopiedAfterOrderlyStop": True,
            "standardDurableLauncherReopened": True, "ownedPortReleasedBetweenProcesses": True,
            "freshContextOrdinaryLoginAfterRestart": True, "syntheticProfileCount": 2,
            "purchasedAndEquippedCosmeticsPersisted": True, "ordinaryTimedSettlementPersisted": True,
            "oneRewardAndOneOwnRecentResultPerAccount": True,
            "discardedDisposableDatabases": True}


signal.signal(signal.SIGTERM, interrupted)
try:
    print(json.dumps(run(), ensure_ascii=False))
except Exception as failure:
    # Do not print browser diagnostics, fixture identifiers, bodies, or passwords.
    print(json.dumps({"status": "unverified", "stage": STAGE, "category": type(failure).__name__}))
    sys.exit(1)
