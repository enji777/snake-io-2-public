# QA-22 / N4: live Chromium SSE stalls without EOF

Run from the candidate's root in a writable local environment, with Node 24,
OpenSSL, Python Playwright, a real Chromium executable and the locked local PG test
packages. The system launcher path can exist without its underlying Chromium binary;
point CHROMIUM at a verified executable.

    npm ci --prefix accounts/postgres-lab
    CHROMIUM=/absolute/path/to/chromium PYTHONDONTWRITEBYTECODE=1 \
      timeout --signal=TERM --kill-after=10s 85s python3 checks/native-pg-n4/run.py

This ports the archived checks/recovery-browser N4 approach to the current
private native PostgreSQL game. Each run creates a disposable PostgreSQL
child and the genuine app's native HTTPS listener, then a separate temporary
HTTPS relay in front of it. All addresses are exactly the numeric loopback
and cannot be changed by input. The relay pins the local certificate when
connecting upstream; Chromium accepts the disposable certificate only in
its test contexts and routes no requests to other origins. The control client
uses verified local TLS and an ephemeral key exchanged over a private process
pipe. The test produces no browser screenshots, identifiers, bearer, cookie,
account passwords or access code in its evidence.

Two actual Chromium contexts (390 CSS-px touch emulation and 1280 desktop)
use the menus to create separate synthetic accounts, join an ordinary timed
room, and run production game code. Each fault begins when the affected
browser's most recent received game snapshot was active. The scenarios use
separate disposable stages, because natural eliminations could otherwise
finish a first match before the second fault. Local round duration is reduced;
client/server heartbeat and retry constants are unchanged.

1. With API reachable, stall the mobile actor's already-live SSE by discarding
   upstream data and never propagating upstream EOF. Verify the healthy desktop
   actor and live API. The real server eventually closes upstream for lack of
   heartbeat proof. The relay records that downstream stays open until
   Chromium's watchdog closes it; UI visibly marks offline/disables boost and
   old-path/old-bearer automatic reconnect returns the same seat without new
   join.
2. Repeat against the desktop actor while the API toggles up/down/up/down
   independently. API down is an actual loopback socket destroy; the held SSE
   still receives no EOF from the relay. The next two stream opens get temporary
   503s, then the original production backoff retries and the same seat recovers
   once the test restores API and then SSE. The mobile peer stays online.
3. In each match, compare the normalized scoreboard and the final's canonical
   fingerprint observed on both real streams. Poll each wallet/history; the
   local PG owner verifies exactly one settled receipt, two +10 ledger entries,
   and balances [110, 110]. Browser supplies only one initial room join per
   player.

Watchdog target is 6 s from the last forwarded snapshot; accept 5.3–8.5 s
for local scheduling. Retry intervals follow the production 350/700/1400 ms
with explicit wide scheduler tolerance, not assay latency/SLA. Timings are
on the relay's single monotonic clock. N4 is a conditional HTTP relay diagnostic,
not true packet shaping, WAN, N1/N2, full N3, 65 s browser budget exhaustion,
or a physical phone/Safari/performance/release check. Chromium version is
reported, not assumed current stable.
