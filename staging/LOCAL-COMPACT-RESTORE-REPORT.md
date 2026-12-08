# Local compact transport and PostgreSQL restore verification

## Game transport

Real Chromium 153, 1280 desktop and 390 CSS pixels with touch emulation, connected via isolated native HTTPS to the game and disposable PostgreSQL. Independent repeated browser proofs:

- 141 equal active-tick pairs, 214,392 → 139,492 snapshot-SSE bytes (34.94% saving).
- 45 equal active-tick pairs, 67,406 → 44,092 snapshot-SSE bytes (34.59% saving).
- A deliberately malformed compact payload injected only in the browser fixture caused fallback to ordinary JSON without changing the same room, bearer or seat. The second pass compared 124 equal post-fallback ticks and traced a trusted touch event to a new input request and real SSE acknowledgement. Both players saw the same rendered result in each round. PostgreSQL recorded two receipts total and exactly +10 each per round. Default remains ordinary JSON.
- In the separate deterministic eight-by-108-segment fixture over pinned loopback TLS, snapshot SSE bytes were 1,734,918 → 554,334 (68.05%) in Night and 1,760,484 → 579,900 (67.06%) in Ice. That fixture does not establish wall-clock throughput, hosted traffic, TLS/TCP byte counts or real phone FPS.

## Database continuity

With Debian PostgreSQL 17.12 CLI tools extracted to a private fixture directory after verifying the Debian SHA-256 digests, the actual SQLite migration and real `pg_dump` plus `pg_restore` round trip passed. Account, balance and match receipts were preserved. The independent physical backup used `pg_basebackup`, verified its manifest without parsing WAL via the manifest checker, then the actual restore server replayed one archived segment, stopped at the named target and promoted. The post-target write was absent, the already applied payment was not duplicated, and the pending reward settled once. Lab base backup 1,072 ms and recovery until ready 163 ms in one run, not a production RPO/RTO claim. The tests use only disposable data, and the existing hosted build and database were not changed.
