# QA-22 bounded signed PostgreSQL multi-room smoke

```sh
npm ci --prefix accounts/postgres-lab
node --test checks/native-pg-load-smoke/load.test.mjs
```

Local only, requires Node 24, OpenSSL, and the locked embedded PostgreSQL package. There are no target URL, account, preload, arbitrary room-count or external runtime arguments. The runner constructs a named disposable PostgreSQL child and the current native signed HTTPS staging factory. Its Node driver stays in a separate process from the application and verifies the generated localhost certificate. Both processes are bounded; credentials stay in their private pipes/clients and are never emitted in the report. No games or database rows are seeded or modified directly, other than the normal initialization of the empty synthetic schema and restricted runtime role.

Derived from the archived DEV-23 exact timed/calibration method: signed clients enter real ordinary rooms, consume SSE and acknowledge live heartbeats, and prove accepted control sequence numbers in authoritative snapshots. This smoke uses three rooms of four distinct signed players and three waves on the same roster/session, with two room arenas represented. Each wave requires three separately sampled fresh full rosters, one exact SSE control acknowledgement for each of the 12 actors, a 409 for a duplicate start in each active room, three coherent room finals, and exact new wallet/history state. The independent DB owner audit requires nine settled receipts, no pending receipt, 36 matching legitimate ledger/outcome entries, +30 per wallet, four payouts per match, and three payouts per account.

These are brief 3.75 s ordinary timed rounds with actual network traffic against loopback. Freshness samples are not a guarantee of continuous simultaneous occupancy; this is not browser/real-device/WAN/network-profile performance, real 128-seat capacity, 60 min steady state, 2 h soak, or a hardware-isolated comparison. Reported per-wave elapsed time includes orchestration and settlement and is not end-user latency.

## Owned 128-seat topology calibration

Run `SNAKE_NATIVE_LOAD_128=1 node --test checks/native-pg-load-smoke/load.test.mjs` only on a development computer. Selects a fixed native-owned HTTPS/PG test mode: 16 rooms, 8 seats per room, one timed wave, 16 signed participants (one per room), and 112 genuine network guest clients. No provider, external URL or service can be passed; the standard Render/staging and local launcher settings are unchanged. Existing account and room rate limits stay intact: the local single-IP driver admits four groups of 32 with 61-second separations between groups. All open connections continue servicing normal heartbeats. Allow about four minutes on an idle development computer.

The driver verifies actual authoritative snapshot overlap at the full topology and input acknowledgements on both arenas, identical finals per room, and one payout per signed account only. The driver deliberately does not collect calibrated CPU/network latency numbers, and this one brief wave only qualifies the synthetic topology and accounting. It cannot satisfy QA-22's reserved 2 vCPU/4 GiB, hour-long steady run, two-hour soak, OS-level network profiles or physical-device checks.

## Owned bounded timing trace

Set `SNAKE_NATIVE_LOAD_TIMING=1` alongside either topology. The verified localhost native test factory alone grants timing capture; default game, stock launcher and Render have no metric accessor or route. At each real 40 ms app callback, the trace records monotonic time, late scheduling versus the previous callback plus 40 ms, total callback time, summed simulation across rooms, JSON snapshot building, write enqueue time, active rooms and connected seats. Timing is integer microseconds for durations, without names, IDs, wall time or frame bodies. Snapshot write is Node enqueue time, not client-network latency. The ring overwrites the oldest row at 8,192 rows; any loss is explicit and timing calibration rejects it. A long reference run must drain the bounded buffer repeatedly, retain the evidence privately and separately measure proper event loop lag and kernel network profiles.

The fixture prints a numeric raw trace and descriptive p95/p99 for ticks with the expected active topology only. These short calibration values are not an acceptance decision. Sending no observer flags yields no trace.

## Continuous collection, exact end marker

Capture pages have at most 256 records, each with a global ordinal independent of ring wrap. The local process hands off populated pages about every 800 ms and waits on pipe backpressure instead of accumulating an unbounded write buffer. At shutdown the driver stops the periodic reader, waits for the current write, takes the remaining bounded pages in one synchronous cutoff, and declares the last-produced ordinal before the ordinary database audit. The reader rejects missing or replayed pages, overwrites, nonmonotonic ordinals, invalid samples, oversized evidence, and missing final flush; full-room occupancy is independent of evidence continuity.

The trace collector has separate deterministic tests that rotate a deliberately tiny ring while consuming 180,000 synthetic numbered samples. That validates collection length and page integrity, not a played hour or two-hour soak. The real application check uses the existing short ordinary JSON topology calibration. The current short driver still prints the verified numeric record set for inspection; an actual long-host runner should persist pages to its own bounded evidence artifact as they arrive, separately from any game logs.

## Body traffic at each recipient

Enable `SNAKE_NATIVE_LOAD_TRAFFIC=1` for either calibration topology. Each live TLS client records the UTF-8 bytes of its complete **ordinary active SSE snapshot** records, including record delimiters. These are receive-time bins anchored at the first active snapshot of each wave. A partial trailing second is not counted in bytes/second, a true empty complete bin stays zero, and idle/settling/results and heartbeats do not contribute. The trace has anonymous fixture-client strata and reports a separate p95 per recipient (and the worst of those p95 values) by arena, rather than pooling all clients into a percentile. Snapshot frame-size quantiles include every received active snapshot. No response contents, IPs, room/player/account IDs, or credentials are kept.

Ordinary gameplay in this short scenario is not the fixed eight-long-snake worst case, compact mode, a packet impairment profile, HTTP/TLS/IP overhead, or a release pass. A formal N2/fallback trial must capture per-recipient body and interface bytes separately under the actual chosen network conditions and chosen shipping format.

## Several public-economy waves in the same sessions

    SNAKE_NATIVE_LOAD_PUBLIC_WAVES=1 \
    SNAKE_NATIVE_LOAD_TIMING=1 SNAKE_NATIVE_LOAD_TRAFFIC=1 \
      node --test checks/native-pg-load-smoke/load.test.mjs

This selects only a disposable signed `public-v1` PostgreSQL fixture and
cannot be combined with the 128-seat mode. Three four-player rooms keep the
same real SSE seats for 12 ordinary waves; each wave validates same-room
finals, exact control ACKs, full rosters on sampled snapshots and a rejected
duplicate start. All participants start from zero. The first five waves
credit 10 each and the next seven retain ordinary history with a zero-valued
UTC-cap outcome. The expected audit is 36 settled receipts, 60 credits,
84 capped results, 12 original sessions, and no pending receipt. Run
at least three minutes away from real UTC midnight. The test does not
change any clock or seed any wallet/result.

During waves 2, 4, 7 and 10 a second independently authenticated session
reads the previous settled history, logs out, and ceases to be authorized.
The original session stays authorized; the same seat goes on to see the
current final and correctly settled or capped outcome. Twelve registrations
plus four additional logins stay within the native 16/minute same-IP guard.
The game clock, connection paths and production settings are unchanged.

This is longer functional coverage of cap transitions plus real account
reads, not a 60-minute steady workload, a two-hour soak, a measured host
capacity claim, or a recommendation about external hardware. Short fixture
rounds do not establish that all rooms are continuously active.

## Stream timing evidence for a longer controlled run

    destination=$(realpath "$(mktemp -d)")
    SNAKE_NATIVE_LOAD_TIMING=1 SNAKE_NATIVE_TIMING_DIR="$destination" \
      node --test checks/native-pg-load-smoke/load.test.mjs

The optional destination is a canonical absolute directory owned by the
runner, with no group/other access. The observer writes one validated page
at a time to a private 0600 partial file rather than accumulating the
timing rows in memory or printing one large JSON record. The collector
rejects skipped or repeated ordinals, invalid buckets, overflow and lost
ring pages. The runner publishes `timing-v1.ndjson` without replacing
an existing artifact, only after the terminal ordinal, child exit, and
database checks pass. The final file binds the numeric rows and terminal
counts with a SHA-256 integrity digest; this is not a signature. A separate
disk read crosses a limited buffer and verifies the digest/counts.
A killed process may leave a private `.partial` file; it is not evidence
and must not be renamed to the final name. Short tests without this
setting keep the existing machine-readable stdout/percentile summaries.

To verify a saved artifact from this directory:

    node --input-type=module -e 'import {verifyTimingSpool} from "./timing-spool.mjs";
      console.log(await verifyTimingSpool(process.argv[1]))' "$destination"

The 180,000-row file test is synthetic collection/readback, not a played
two-hour run. The separate real signed TLS/PG smoke uses short matches
and leaves all host, device and WAN acceptance requirements open.

## Mixed public accounting at 128 actual connections

    destination=$(realpath "$(mktemp -d)")
    SNAKE_NATIVE_LOAD_128_PUBLIC_WAVES=1 SNAKE_NATIVE_LOAD_TIMING=1 \
    SNAKE_NATIVE_LOAD_TRAFFIC=1 SNAKE_NATIVE_TIMING_DIR="$destination" \
      node --test checks/native-pg-load-smoke/load.test.mjs

This mutually exclusive owned mode runs six waves in the same 16 rooms,
with eight clients per room, one signed player per room and 112 guests.
Start at least ten minutes before a UTC rollover; the fixture does not
move the clock. Ordinary per-IP admission limits are preserved, so most of
the roughly five-minute runtime is setup. Matches are at most 11 seconds.
The definitive audit requires exactly 96 receipts, 80 paid results, 16
capped zero results, no pending receipt and 16 50-coin wallets from zero.
Three side sessions open, read and log out during live waves without
affecting the original game seats. A test failure cannot publish the
partial timing stream as a completed artifact. Optional body measurements
are loopback UTF-8 SSE payloads, not packet-level bandwidth.

This is a larger local exercise of mixed traffic and economy, not
dedicated-host capacity, continuous hour-long play or a two-hour soak.
It changes no game rules, default mode or hosted options.

For a portable evidence summary, keep the command's stdout as
`<evidence-directory>/full.log`, choose
`SNAKE_NATIVE_TIMING_DIR=<evidence-directory>/timing` (0700), then run
`python checks/native-pg-load-smoke/summary-128.py <evidence-directory>`.
The parser verifies the timing digest, exact payout/cap audit and sample
counts, then reports spans with all 16 rooms active and all 128 seats
connected. It retains only anonymous per-recipient body measurements and
numeric timing, not the fixture's HTTP credentials or frames.

## Cookie-backed recovery during the 128-seat mixed workload

Use `SNAKE_NATIVE_LOAD_128_RESUME_WAVES=1` **instead of**
`SNAKE_NATIVE_LOAD_128_PUBLIC_WAVES=1`, with the same timing directory and
traffic flags. Four different rooms in each of waves 2, 4 and 6 lose one
test client's actual SSE response for 180 ms. Six signed and six guest
seats total reconnect using their original scoped cookie, receive a new
controller for the same seat, observe a newer server tick and send a
fresh control that must receive its own exact SSE acknowledgment. The
first 768 control acknowledgments and 96 canonical results still apply.
The independent ledger audit is unchanged: 80 paid, 16 capped and no
pending entries or guest credits. The optional JSON summary validates
the twelve distinct recovery observations before reporting success.

The disconnects are deliberately client-initiated at the application
transport. This does not model Wi-Fi, rated packet loss, or a full host
outage. Six short waves are not a steady-hour or two-hour soak.

## Duration-controlled local diagnostic, not reference-host acceptance

`python checks/native-pg-load-smoke/duration-preflight.py` inventories only.
Its `--reference` mode refuses an automatic acceptance claim. Linux quotas
and a cpuset alone do not prove exclusive resources; actual N1/N2 needs a
verified private kernel-level shaping environment.

Run one distinct evidence directory per duration:

```sh
destination=$(realpath "$(mktemp -d)")
SNAKE_NATIVE_LOAD_DURATION=steady-local SNAKE_NATIVE_LOAD_TIMING=1  SNAKE_NATIVE_TIMING_DIR="$destination"  node --test checks/native-pg-load-smoke/load.test.mjs > "$destination/full.log" 2>&1
```

Use `smoke` for 30 seconds in 3×4 and `soak-local` for 120 minutes in
16×8. Long modes only, the match workload begins after all 128 clients
connect; the final round may complete just after the requested minimum.
Run the two long modes separately so they do not compete. All modes
refuse to span a UTC day. They keep each seat, turn over rounds,
confirm exact controls, periodically drop/resume two test streams, read
and log out a side account, and recheck wallets and caps. The actor keeps
only the current round plus one previous round; its control records are
discarded between waves. Disk-backed timing keeps samples bounded and
records the actual number of ticks with the full active topology.
App RSS, heap, external/ArrayBuffer, Node histogram event loop delay
(20 ms resolution), pending/durable active matches and per-wave request
acknowledgments are logged separately. Final-visible→wallet readback is
not the server's receipt→reward latency. The guest actors must remain
without wallets, and final SQL must reconcile every payment and cap.

Incomplete jobs can leave an explicitly partial timing file. Only a
successful terminal audit and verifier publish the final trace.
These same-machine loopback runs keep the current JSON transport,
do not qualify compact network traffic with packets, and cannot
stand in for a reserved 2 vCPU/4 GiB app host, separate measured DB
resources, real Wi-Fi/browser devices or production acceptance.

### Read back a duration report after terminal success

`python checks/native-pg-load-smoke/summary-duration.py <work> steady-local`
works with the coordinator layout `steady.log` and
`steady-timing/timing-v1.ndjson`. Use `smoke` and `soak-local` for their
corresponding files. The reader rejects missing terminal success, incomplete
or modified files and inconsistent economy or topology. Full-active time is
a conservative sum only when adjacent full-topology samples are ≤100 ms
apart. It is not the wall time of active play for every player. The memory
comparison is an early/late median of observed process samples without
forced GC, not a retained-memory assertion. The report retains the local,
unreserved label even when every assertion passes.

### Interrupted duration investigations

Duration mode also writes a private, exclusive `duration-witness.ndjson`
in the timing directory. Use a fresh directory per run. It records
runner start, child readiness, enrollment, validated five-second
resource rows, the child's exit code or signal if the parent observed
it, and an audit marker after verification. Writes are flushed so prior
samples can survive loss of the process. This sidecar never contains
raw stderr, credentials, response bodies, or player data. If a
container and its parent disappear together, no exit record is
expected; the missing record does not identify a cause. On the next
test host keep a separate low-cost heartbeat and check platform
termination logs. Neither a witness nor a partial timing spool is a
successful duration test.

### Run on an independently verified, stable host

After installing the locked development dependencies, use a persistent
private evidence parent directory and invoke from a supervised local
session that can outlive terminal disconnects:

    bash checks/native-pg-load-smoke/run-duration.sh smoke /path/to/evidence
    bash checks/native-pg-load-smoke/run-duration.sh steady-local /path/to/evidence
    # After checking the hour's verified report, schedule the separate soak.
    bash checks/native-pg-load-smoke/run-duration.sh soak-local /path/to/evidence

Run only one diagnostic at a time; don't run near UTC midnight. The
wrapper creates a new private directory per invocation, records host
inventory and exit status, and publishes a summary only when the
independent verifier succeeds. On interruption, preserve the directory
as-is; never splice attempts or rename partials as complete. This still
runs on localhost and does not qualify the formal dedicated app and DB
budgets or real kernel network profiles.

### Reduced-load diagnostic

`smoke-32` (30 s) and `steady-32` (60 min) run four rooms of eight
clients with four signed synthetic players and 28 guests. Room rules,
authentication, and application rate limits are unchanged; the
workload starts after all 32 connections. These modes are for
comparing stability at lower load, not a pass against the 128-seat
target and not evidence for the hosting platform's termination policy.
