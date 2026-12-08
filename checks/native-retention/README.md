# QA-22: local room, socket and heap retention

This is a portable adaptation of the full checkpoint's
checks/load/measure-retention.mjs. From the candidate's root in a fresh Linux
Node 24 process:

    node --check checks/native-retention/measure-retention.mjs
    node --expose-gc checks/native-retention/measure-retention.mjs
    timeout --signal=TERM --kill-after=10s 175s env \
      SNAKE_QA_RETENTION_CYCLES=100 SNAKE_QA_RETENTION_LONG=1 \
      node --expose-gc checks/native-retention/measure-retention.mjs \
      > retention-trial-1.jsonl 2> retention-trial-1.err

The default is a cheap smoke (8 unmeasured warmup cycles and 4 measured).
The guarded 100-cycle run uses 200 actual controlled guest rounds, with a
sample at 0/25/50/75/100. Repeat in a second fresh dedicated process to
test repeatability. Do not mix either with a formal load/capacity benchmark.
A short local diagnostic may share the cloud environment with unrelated
work and must not be reported as a fixed-host capacity/latency result.

The runner checks byte-exact ESM source identity against its read and one
narrow injection anchor. Only its in-process ESM load receives a read-only
symbol-keyed heap-counter probe: no game files are edited, no HTTP probe is
added. The listener binds an ephemeral 127.0.0.1, the isolated guest-only
account store is fresh in-memory SQLite, and the HTTP driver uses a bounded
set of 16 source aliases in 127/8. No credentials, real records, PG,
published server, other network host or packet shaping are used.

Both Night and Ice are exercised. Every admitted stream receives genuine
SSE welcome/snapshot and acknowledges a genuine heartbeat. Each pair sees
the same full authoritative final for the two seats. Quick completes
one round, sends both genuine leave requests, verifies cleanup, and creates
a distinct second quick room. Ordinary timed completes a same-room
rematch and then closes both SSEs as the UI would. Match countdown and
active phase are shortened to 160 ms each; room session/empty TTLs are
accelerated to 360/410 ms without changing the cleanup path. This is
sequential lifecycle churn, with at most one two-seat room at a time,
not concurrent load.

Each cleanup must return live rooms, seats, SSE links/listeners, sockets,
reader promises and pending work to zero. At each checkpoint the server
emitter listener count must remain at the warm baseline; no recorded
active resource type may grow, and known admission limiter keys may never
exceed 16. The medians of three two-GC probes (with quiet intervals) capture
heap, RSS, external and ArrayBuffer values. An investigation signal is
monotonic post-GC heap growth with last-minus-first exceeding the largest
of 256 KiB, 10% of the warm heap, or three times the widest sampled
intra-checkpoint heap range. Inspect RSS/external/ArrayBuffer separately.
The heuristic does not establish an absence of leaks; Node's resource list
does not account for every unref/native resource or attribute retained bytes
to the app versus the same-process driver.

Only a zero-exit run with all expected checkpoints, finals, genuine
heartbeat proofs and final summary counts is execution evidence. No
physical device, Internet check, native PG/payout, production TTL,
reference 128 simultaneous clients, load budgets, soak or release
acceptance is claimed.
