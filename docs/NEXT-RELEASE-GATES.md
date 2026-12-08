# Before a public release

**Decision for this candidate: keep it local/test-only.** Preserve the verified source, do not treat diagnostic fixtures as release authority. The ordinary launcher is distinct from the isolated PostgreSQL/HTTPS lab and the current hosted test build. Do not copy real data into the fixtures.

| Gate | Evidence here | What remains |
| --- | --- | --- |
| Paid timed results, registration, store, reconnection | Real local Chromium with native PostgreSQL, separate 5/15/70-second and held-stream cases, identical/immutable final and one grant per eligible account | Qualify the same checks on the exact intended host/migration and user-facing candidate |
| Accounts and privacy | Password recovery, export and logout-all run together in explicit local native TLS lab and default off outside it | Review final hosted configuration and roles before enabling features; no assumptions about an existing account store |
| SQLite to PostgreSQL, logical restore and local PITR | Separate real logical dump + restore and physical named point, no duplications; local portable SQLite upgrade and code rollback saved both synthetic profiles and receipts | Validate target backup, provider recovery process, RPO/RTO, canary, isolated restore and data-vs-code rollback contract with owner |
| Network and capacity | N0 mixed snapshot and N3/N4, diagnostics only | Actual network-level N1/N2 loss/jitter/throughput and formal reserved-host 128 seats, 60 min + separate 2 h. Local preflight lacks visible cgroup-v2 reservations and private netlink |
| Platforms | Chromium desktop plus mobile-width/touch emulation | Device and browser matrix: physical iPhone and Android, Safari/macOS and supported desktop/OS checks; verify actual 120 Hz rendering separately |
| Publisher and operations | Reproducible checksummed candidate, documented isolated launch and test report; read-only status panel | Have exact source SHA, target, effects on active matches/profiles, monitoring/alerts, known rollback and explicit scoped approval before any hosting/GitHub change |

## Proposed rollout sequence, not executed

1. Name the exact privately validated commit/build and verify host identity, database storage type and retained profiles. Establish the standalone recovery environment. Make/verify synthetic and then separately authorized target backups before any mutating step.
2. Run queue drain and observe completed receipts (do not double-replay a receipt to compensate for an assumed timeout). A code rollback must not mean a data rollback. Never downgrade a migrated schema without a proven compatible pair or an owner-approved isolated restore.
3. Deploy the named version only to the approved target after the appropriate authorization. Start with a canary, verify health, match results and rewards with authorized test accounts, then check identical final and single reward before opening further access. Leave paid, competitive and unrelated features out of the 1.0 release.
4. Abort if authority is unavailable, live data scopes differ, assets are mixed, or published final/ledger invariants fail. Keep durable receipts, record the reason, preserve backup evidence and use the exact approved rollback action. Do not act on vague migration or data reset language.

## Supplemental local evidence

- The stock launcher, not the experimental native lab, upgraded and then rolled back a disposable SQLite database between the verified previous local archive and this package. Two signed accounts with different purchased/equipped skins retained their balances, skins, one award and own history after both transitions. The previous binary was restored from a freshly verified copy, and the launcher released the expected port between runs.
- The separate signed native PostgreSQL smoke ran three four-seat rooms and three match waves (both arenas): 36 accepted input sequences with SSE acknowledgements, nine equal finals and repeat-start refusals, nine settled receipts, 36 +10 ledger/outcome entries and no pending receipt. Every user gained +30. About 16 seconds; this is simultaneous room and payout functionality, not 128-seat capacity, reserved CPU or an internet SLA.
- In one accelerated local guest/SQLite retention sample: 100 cycles, 200 finished rounds, 300 heartbeat acknowledgements. At all five post-GC checkpoints no rooms, seats, streams, readers or pending finals remained; listener/resource counts stayed at the known fixture baseline. Heap +439,024 bytes (below this sample's 1,032,519-byte trigger), external/ArrayBuffer +65,536 bytes then flat, RSS +20,127,744 bytes. This sample did not identify retained gameplay resources; it does not explain the RSS increase or pass the long concurrent PostgreSQL/production retention gate.

## Candidate identity and evidence review

The offline release evidence checker under checks/package will refuse to promote an emulated phone, application delay, unreserved smoke or another build's result to the corresponding required gate. It identifies missing/partial/failed or insufficient evidence, and requires manual review even if every witness declares pass. The optional proof-directory review also rejects a pass with a missing or altered local witness file; matching hashes do not validate the witness claims. Use the exact packed SHA-256, review each referenced proof separately, and do not confuse this output with approval or a deployment command.

## Current Quick and bundle witness

The isolated current-game signed HTTPS/Chromium/native PostgreSQL Quick fixture covered two Night rounds including an acknowledged same-session rematch, and the next Ice round after cancelling one waiting search. Both clients agreed on final and received fresh seats; clearing the invitation did not join the parent sandbox. Both accounts stayed at their starter balance, the former guest had no retroactive result, and there were no match receipts, awards, or duplicate mutations. This is not a test of real packet-loss cancellation or the full training-offer timer.

The separate owned native TLS SQLite route witness verified 16 selected authorized assets by independent exact SHA, after anonymous resource denial and a verified local gate. A fixture deliberately serving an older client file while both it and health returned HTTP 200 was rejected by the witness. A redirected credential-bearing gate and an unsafe route produced no requests to another owned loopback origin. This is not a deployed-host check, and matching a selected asset graph is not proof of game/database readiness. The hosted release still needs exact authorization and applicable acceptance evidence.

### Isolated release starter profile

The separate named `public-v1` profile has local native PostgreSQL evidence: new accounts start at zero/no paid cosmetics, while existing demo wallets and items survive a profile switch. The standard demo profile keeps 100 only for new demo accounts; registering and then switching does not backfill a grant. This is not a live database migration or permission to expose the test stand. Verify the final target and all remaining admission, cutover, backup and hosted gates independently.

The named release profile now also requires matching owner-provisioned database evidence. Startup and registration both refuse a mismatched profile; a live stale demo process cannot register after the stored policy switches. This is a startup/registration fence only, not a deployment switch or data migration. Data availability and approval gates are unchanged.

## PostgreSQL owner handoff: maintenance, not a rolling restart

The current closed Render entrypoint uses in-memory SQLite. Setting a
PostgreSQL URL alone does not change it. A hosted PostgreSQL entrypoint,
restricted role, schema/connection validation, real provider backup and
synthetic canary must be qualified separately before changing that stand.

For an already durable environment, keep exactly one match owner per
database. The second process cannot become ready while the old process
owns the PostgreSQL lock. Draining rooms does not release that lock.
Render's [normal deployment order](https://render.com/docs/deploys#zero-downtime)
checks the replacement before routing traffic to it and signals the old
process later. Do not prescribe an ordinary rolling deploy or dashboard
restart for this single-owner workflow. Do not bypass the lock to get
a green health check.

The first approved handoff needs a maintenance window, a tested way to
prevent the provider restarting the old process, and a tested way to
keep admissions closed independently of the game process. Prove these
controls on disposable infrastructure before scheduling real downtime:

1. Record both exact code revisions, compatible schema/profile, the
   database identity and the independent verified backup/restore proof.
2. Block admissions while allowing current matches to finish. Require
   zero active, preparing, settling and unconfirmed starts. Inspect
   persisted results and unresolved payouts. If drain times out, cancel
   the handoff and review the receipts; never blindly replay payouts.
3. Stop the old game and confirm it is no longer serving and its
   authority session has ended. The stored owner row can outlive the
   session; the row alone is not proof of a held lock. Start one
   replacement on the same approved database with admissions still closed.
4. Verify readiness plus new authority, old profile/skin/history and
   receipt parity, and one new timed match with authorized test accounts.
   Reopen only when both canaries see the same final and exactly one
   eligible reward each, and a reconnect does not pay again.
5. On failure keep admissions closed. Stop the replacement before
   starting the compatible previous code on the same database. Do not
   roll live progress back to an older snapshot as a code rollback. If
   no compatible safe rollback is proven, hold for recovery review.

The local process/pool lifecycle test and signed Chromium restore
witness cover the lock refusal and peaceful handoff. They do not prove
a Render configuration, real downtime, or managed data retention.

### Read-only target check

The separate candidate preflight expects an explicit database name and
economy profile and a fresh connected runtime client. It checks the
authenticated session role, database identity, primary/durability
settings, expected schema and restricted grants before a game claims
authority. Its read-only transaction is rolled back; it does not migrate,
read actual profile rows, or take ownership. Use it only behind a future
provider adapter that independently verifies TLS hostname/CA, pins the
intended endpoint, uses direct session-affine connections (not a transaction
pooler), configures bounded connection and query deadlines,
and owns cleanup of the client and pool. The native test checks the
database-side contract on synthetic loopback PostgreSQL, not the provider
transport. A matching database name is not proof of provider identity.

### Verified database transport (local candidate)

The opt-in transport takes explicit connection fields, not a connection
string or environment variables. Every new connection verifies the CA
and exact PostgreSQL certificate hostname with TLS 1.2 or newer. A
short-lived first connection proves the SQL contract and closes. Only
then does the transport return a new dedicated pool; each new pool
connection repeats the TLS and SQL checks. Errors from the probe are
reported using safe fixed categories. The adapter does not invoke migrations,
listen on an HTTP port, or claim game ownership on its own.

The native rehearsal uses a short-lived CA and a PostgreSQL process
on loopback; a wrong issuer or wrong hostname is rejected. This
demonstrates authentication of the PG endpoint, not certification of a
particular hosting plan or failover topology. Do not configure this to
use a transaction pooler: one backend session must remain reserved for
the match-authority fence. Keep the existing Render entrypoint unchanged
until the independent maintenance, startup supervision and provider
gates are accepted.

### Standalone read-only check before a handoff

For an explicitly approved, already provisioned direct PostgreSQL
endpoint, the closed launcher also has a check-only invocation:
`node staging/closed-postgres.mjs --check-postgres`. Provide
`SNAKE_ACCOUNT_STORAGE=postgres`, the dedicated `SNAKE_PG_*` environment
fields and `SNAKE_ACCOUNT_PROFILE` through the operator's secret channel.
Do not pass credentials on the command line. This mode does not need
an HTTP port, the website origin or the closed access code.

`closed_postgres_target_checked` means the pinned TLS endpoint accepted
one short-lived read-only schema/role/durability probe and that the client
closed it. The command creates no pool or game listener, takes no match
lock, runs no migrations, and can succeed while the old game still owns
the database. It is not a readiness or handoff result, a backup check,
or authorization for a deployment. Check those independent gates before
touching the old owner or opening traffic.

### Closed PostgreSQL launcher rehearsal

The optional closed launcher binds only IPv4 loopback, uses Secure gate
and account cookies, validates the HTTPS public Host/origin before an
application request, and opens HTTP only after the actual durable game
has database authority. Distinct liveness and readiness endpoints
permit a controlled stop; an authority loss exits the old owner, not a
second attempt to claim. Test behind an independently verified HTTPS
proxy handling the production admission rules, forwarded Host, and SSE.
A configured local proxy is not proof of proxy placement or networking
on the current hosted service. Standard rolling deploy is still blocked:
its readiness ordering is incompatible with the single match owner.

For the local closed launcher, an operator can use the separate
`SIGUSR2` preparation phase. Existing connections must still be routed
to the old app; an automatic proxy-wide eviction on unready is not
compatible. A successful drain log confirms all in-memory starts and
final writes have finished; it does not transfer authority or replace
the database receipt review. Do not start the replacement until the
old process has subsequently exited cleanly on `SIGTERM`. If the
drain is incomplete, keep admissions closed and investigate rather
than starting a competitor or blindly declaring the release successful.
On this opt-in launcher the phase also refuses new account write HTTP
requests (including login, logout and store changes) while preserving
authorized reads. Requests accepted before the fence must finish at the
handler, not just close their sockets, before the drained signal succeeds.
In-flight matches can still record their final and settle their rewards.

This is not a database-wide write freeze: the local outbox and unrelated
authorized database clients are outside the HTTP fence, and a timed-out
operation is not proof of quiescence. Stop the old owner and independently
verify the remaining writers and queues before any cutover that needs no
writes. The stock temporary Render launcher does not use this fence.

### Ingress cadence and long-lived continuity

Before considering compact format ready on a target host, compare ordinary
and V3 in the same approved match through its actual ingress. Record the
client-facing HTTP version and encoding, complete-event p95 and maximum gap,
long gaps and bursts, plus actual client control/reconnect and final parity.
No single header or loopback fixture proves the deployed ingress behavior.
The HTTP [no-transform directive](https://www.rfc-editor.org/rfc/rfc9111#section-5.2.2.6)
discourages representation transforms; even an honoring intermediary can
buffer. The present verification does not exercise Render.

The separate long-duration trials remain paused. If later approved on
Render, include an independently tracked long-lived subscription: the
[platform documents up to 100 minutes per HTTP response](https://render.com/docs/render-vs-vercel-comparison#long-running-requests-and-jobs).
A two-hour scenario that opens new subscriptions each wave is not that
witness. A short forced-close test can verify recovery behavior but cannot
verify the provider limit or replace the long test. Separately, a provider
maintenance page is not evidence that the old game surrendered its
database ownership; qualify the actual stop and replacement controls.
