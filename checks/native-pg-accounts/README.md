
## Release economy: first paid skin

`python checks/native-pg-accounts/first-skin.py` opens the real zero-wallet owned release profile in Chromium, sees the ordinary solo timed and UTC-cap rules in the shop, then plays six ordinary solo matches. Five can earn 50 total; the sixth writes an explicit zero-valued daily-cap outcome. Behind the private fixture pipes only, the runner advances the disposable Node clock one UTC day, without adjusting PostgreSQL/host/browsers or exposing a route. The next actual timed match earns 10. The player buys and equips the 60-coin Mint skin once and sees it retained after reload. The owner audit is counts and amounts only. No claim is made about a real day passing or user session totals. The reference wallet/catalog values are for this exact candidate, not promises for each player or hosted release authorization.

## Full settled history (DEV-10 / QA-16)

From the candidate root after installing the locked local PG dependencies:

    CHROMIUM=/absolute/path/to/chromium python checks/native-pg-accounts/history-pages.py

Two isolated Chromium contexts use signed loopback HTTPS and disposable
PostgreSQL. The 390 CSS-pixel touch context plays 22 ordinary same-room rounds
with the standard public economy and shortened fixture rounds. Only the first
five settle at +10; the next 17 remain in history with the daily-cap reason.
The test crosses the 20-entry preview, then finishes a new round in a second tab.
This must not reorder the open cursor chain. The player can load its older
entries or explicitly refresh to the first page, then see all 22 exactly once.
It checks focus after loading and refreshing, an empty separate account, and
clearing history on logout. The fixture independently audits final and payout
counts. Run away from the real UTC midnight boundary so the fixture uses one
earned day. No production service, real user records or physical phone is used.

## Named release profile and reward help

Set `CHROMIUM` to an available Chromium executable and run
`python checks/native-pg-accounts/public-profile.py`. The two independent
native PostgreSQL profiles use disposable signed loopback TLS. The release
profile displays the UTC cap and zero-wallet start at 390 and 1280 CSS px,
including after reload; logout clears the active rule copy. The demo profile
still starts with 100 and keeps test-currency wording without a public reward
guide. This changes presentation only; no policy, hosted data or live service
is under test.

## Account form transport when scripts are absent

`python checks/native-pg-accounts/auth-form-transport.py` uses Chromium
(CHROMIUM) and Playwright WebKit with disposable loopback SQLite, not PG.
It exercises actual Enter and submit actions with JavaScript disabled
and with only the profile module unavailable inside the game. Neither
sends an account request or navigates. With the module loaded, normal
registration, logout and login via Enter issue exactly one API request
per action. Only metadata and synthetic profiles are used; no credentials
are written into the JSON result. This is separate from signed native PG
recovery and owner export tests.

## Embedded profile export

Run `python checks/native-pg-accounts/embedded-export.py` with an actual
Chromium executable (CHROMIUM), installed Playwright WebKit and the local
locked PostgreSQL dependencies. The fixture uses signed loopback TLS.
Each engine downloads an actual JSON for each of two synthetic profiles
without closing or leaving the game's profile dialog. Other profile
details and secrets are absent. When the fixture holds one successful
response, closing the dialog unloads its document and prevents a download.
Reopening offers a new request without retaining the password. SQL audit
proves no change in wallets, sessions' epochs or match/settlement state.
All flags remain unchanged and no used environment is a live stand.

## Browser upgrade, database restart and independent logical restore

Run `python checks/native-pg-accounts/upgrade-restore.py` from the candidate
with CHROMIUM, SNAKE_PG_BIN_DIR (native PostgreSQL 17 tools), SNAKE_PRIOR_ROOT
(the exact unpacked earlier release and locked dependencies), and
SNAKE_PRIOR_MANIFEST (the independently expected manifest SHA-256).
The fixture hashes every listed previous file before running its code.
Both PostgreSQL clusters listen on disposable IPv4 loopback ports and are
spawned by the fixture. The app binds separately to native loopback TLS.
Never substitute a real data directory, database URL or credentials.

The old app plays a genuine signed ordinary round with two accounts that
own different cosmetics. The fixture closes the old runtime, restarts the
same PostgreSQL data directory, applies the economy fence with the demo
profile unchanged, and starts the new runtime. It then uses pg_dump and
pg_restore in a different cluster without dropping ACLs. The rehearsal seals
the custom archive with SHA-256 and length, rejects a same-size modified copy
before restore, rechecks the intact copy and passes the checked open descriptor
to pg_restore. It checks the restored
profile row permissions, and revokes copied sessions before accepting traffic.
Real Chromium clients can log in again and get the same balances, equipped
items and exact match history. A signed player tries Quick, bot training and
sandbox; two guests play an ordinary timed match. Final SQL proves the original
two +10 payouts, exact final receipt and absence of any new receipts or awards.
The backup is removed. The digest is an integrity witness against the trusted
receipt already held by the rehearsal, not a signature or encryption. Local
timings are not provider RPO/RTO.

The same rehearsal then drains the restored game and starts a separate
contender process. The contender cleanly fails before listening, and
the first authority and saved receipts are unchanged. After the old app
closes, a fresh game and pool acquire authority against the same running
database. Both Chromium clients sign in and see exactly the prior
balance, skin and history. This does not start a hosted service.

Before opening the restored app, the PostgreSQL target check refuses a
wrong database/profile, an owner login, a runtime column grant that would
allow editing a match ledger, and removed registration/round privileges.
The successful check is read-only and the two synthetic wallets remain
unchanged. This is native SQL evidence, not provider TLS or an actual
hosting migration.

## Verified PostgreSQL transport and server restart

From a checkout with the locked lab dependencies installed, run
`node --test accounts/postgres-lab/hosted-pg-transport.native.test.mjs`.
This generates a disposable local CA, starts actual TLS-enabled PG17,
and refuses a wrong issuer, hostname and account economy profile before
constructing a runtime pool. A real restricted TLS session reports its
backend identity and encryption. Two successive game instances behind
the test gate start through separate verified pools: a synthetic player
buys and equips Mint, then sees the exact same balance and inventory
after restart. Both the HTTP hop behind the proxy boundary and PG are
local. This does not certify external browser TLS, Render deployment,
or cloud database durability.

## Closed PostgreSQL CLI behind an HTTPS proxy

Run `node --test accounts/postgres-lab/hosted-pg-launch.native.test.mjs`
with the same locked lab dependencies. The fixture runs the exact CLI
as child processes, real server-side PostgreSQL TLS, and a separate
trusted loopback HTTPS reverse proxy. It checks bad TLS configuration
does not announce readiness, unauthorized clients and wrong Host are
denied, a concurrent launcher cannot replace the owner, and SIGTERM
followed by a new process preserves the signed account and purchased
skin without a duplicate event. This uses owned synthetic data and
does not deploy the site or certify a cloud proxy.

The CLI proxy case also starts a real timed round and requests
maintenance through the process signal. The game finishes while
new rooms are refused and existing profiles are readable. The signed
account and guest see the same final; only the signed account receives
+10. The next process preserves that exact balance and skin. An
independent 390 px Chromium directory check verifies the maintenance
message, focused but disabled room cards, and manual join only after
the directory confirms fresh data.

### Кланы: резервное восстановление (локально)

```sh
SNAKE_PG_BIN_DIR=/absolute/path/to/pg17/bin node checks/native-pg-accounts/clans-restore.mjs
```

The opt-in PostgreSQL clan witness uses two disposable PostgreSQL 17
clusters on IPv4 loopback, the exact game/profile server and synthetic
accounts. It restores a verified pg_dump archive into the second cluster,
discards copied sessions, then checks the clan roster, owner, outstanding
invitation and unchanged economy before accepting and removing a member on
the restored copy. It does not import clan tables from SQLite or touch a
hosted database. The native fixture dependencies must be locally available.
