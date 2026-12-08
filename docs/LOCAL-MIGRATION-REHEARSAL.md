# SQLite to PostgreSQL rehearsal: source safety and a lost commit reply

Twelve checks ran against local disposable data, five of them using native PostgreSQL 17.12. This is separate from the stock launcher's SQLite file copy and from the physical PITR test. No production host, real accounts, target credentials or migrated user data are accessed by these commands.

- Standalone source preflight reads a bounded immutable file, compares an explicit checksum, rejects symbolic links, journal-dependent input and locally inconsistent wallet data, and emits counts only. Do not copy an active SQLite data file or bypass a pending WAL.
- A consistent snapshot of a game that still has active timed matches is rejected before the target transaction begins. A drained synthetic snapshot preserves legacy final receipts, pending payouts and empty scopes correctly. A same-name view or incompatible lifecycle table is not mistaken for an older valid schema.
- The native target remains unchanged when a deliberately deferred write fails late. Retrying once preserves the original balances, history, cosmetics, receipts and pending awards; the same already consumed source cannot import new money. Source bytes are unchanged, old sessions/cursors do not carry over and fresh login is required.
- A lost acknowledgement after a real migration commit is not evidence that the transaction failed. Read-only reconciliation can match the target with separately trusted provenance, without repeating migration or performing ordinary writes. If the record of ownership/provenance is uncertain, stop rather than guessing.

From the candidate, after installing the locked development dependencies, run the preflight unit test and the explicitly synthetic native fixtures. The commands do not use externally supplied database URLs:

```sh
SNAKE_QA_PG_MIGRATION_RECONCILE=1 SNAKE_QA_PG_MIGRATION_HISTORY=1 \
SNAKE_QA_PG_MIGRATION_ACK=1 SNAKE_QA_PG_MIGRATION_ATOMICITY=1 SNAKE_QA_PG_DRAINED_SOURCE=1 \
  node --test accounts/postgres-lab/check-sqlite-copy.test.mjs \
  accounts/postgres-lab/checks/migration-{atomicity,commit-ack,drained-source,history-parity,reconcile}.test.mjs
```

Even a matching local report does not authorize or certify a target-host migration/restore. Verify exact instance identity, isolation, active room drain, authoritative backup, transaction identity, target data scope and rollback prerequisites separately before seeking approval for a real deployment.

## Local cutover and return rehearsal

Nine cutover checks and eight rollback checks passed. In one two-process local run, the current host fenced new admissions but kept a signed in-flight game and its final SSE alive. Ingress stayed parked until the old process exited, the new process opened the same private SQLite inode, and the readiness callback resolved. The deliberately delayed durable receipt then settled once and the new host admitted a fresh session.

In the separate guarded return run, B returned HTTP health 200 but readiness 503. Ingress remained parked. Only after explicit refusal/stop and a matching pre-pinned same-code archive fingerprint did A2 open the same inode and verify the original result. It did not repeat the +10 grant. This same-code process rehearsal is not a real provider cutover or a downgrade. The separately tested previous→current→previous SQLite launcher upgrade covers a known compatible local pair only.

Preparing a candidate does not grant GitHub, DNS, publishing, host or real-database permission. A live recovery run also needs authorization for the exact target and an explicit choice of reversible code/data recovery, with separate integrity checks and rollback plan.
