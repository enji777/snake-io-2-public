# QA‑21 local native named-point recovery proof

This opt-in functional test is **physical** PostgreSQL recovery: a native
`pg_basebackup`, completed archived WAL, a newly restored instance and
`recovery_target_name`. It is not a copy of data SQL, a logical dump, or a
cold-directory restart. It is not provider RPO/RTO, a deployment procedure,
or approval to change a live cluster. Run only on a disposable development
machine, by itself (not in a benchmark slot).

## Run

From `accounts/postgres-lab` with its existing pinned dependencies installed,
under an unprivileged Linux user:

```sh
# Directory containing pg_basebackup and pg_verifybackup from major 17:
export SNAKE_PG_BIN_DIR=/absolute/path/to/postgresql/17/bin
SNAKE_NATIVE_PITR_FIXTURE=1 node --test pitr-native.acceptance.test.mjs
```

The packaged `@embedded-postgres/linux-<arch>` provides the native 17 server
and initdb. The PostgreSQL 17 tools are separate, checked for executable
paths and exact major. The test does not start anything without opt-in.
A generated `/tmp/snake-qa21-pitr-*` directory holds both PGDATA directories
and the archive. Ports are ephemeral IPv4 loopback; SQL checks the expected
bind, port, user, database, Unix sockets disabled and owned data directory
before fixture writes. Connections/clients use throwaway credentials, not
PGSERVICE/URLs. The source and restored instances never listen together,
and the test checks refusal on their stopped ports. It retains its owned
directory if native process cleanup fails; do not remove PGDATA while a
process might still be writing.

## What a PASS proves

1. Base backup completes while source is live with WAL archiving, fsync,
   full page writes and synchronous commits. The backup must contain no WAL
   segment of its own. `pg_verifybackup --no-parse-wal` verifies the
   manifest/files; it does not independently parse archive WAL. The native
   logger and SQL assertions separately prove the promoted restored server
   replayed the archive and stopped at the exact named target.
2. Synthetic profile/skin, a fully applied payout, a finalized pending
   payout and a started match are committed after the base and before the
   target. A later source commit is independently read back, including a
   marker, account update and payout change; its WAL is available. The restored
   database contains the pre-target marker and original data, excludes the
   later marker/skin changes and restores the pending receipt still unsettled.
   A post-target record may be in the same segment as the restore point;
   that still proves a named-record cutoff, not loss of the next segment.
3. Limited runtime grants and stranger denial survive: a restored runtime
   session can settle through its normal SQL entry point but cannot read the
   private ownership table. The restored source epoch cannot act without
   its lost session lock; a new authority claims and aborts the started match,
   and a second claimant is fenced. Two independent workers race the queued
   receipt with exactly one payout. The historical applied receipt does not
   pay again (canonical bytes are retained, and direct legacy replay is
   rejected for a durable match ID).
4. A session deleted on the source after the point legitimately reappears
   when rewound. Before any serving test, an explicit fixture transaction
   revokes all restored sessions and advances the account epoch. **PITR does
   not perform this quarantine automatically.** No app routes or password
   validation are exercised; a production restore must separately reconcile
   post-cutoff password/reset/session state using a nonrewound authority or
   force reauthentication/recovery before traffic. This test does not show
   provider-grade WAL archive durability or backups outside the machine.

The diagnostic records base-backup elapsed time, elapsed start-to-reconnect
for this local promoted restore, and the fixture's target-to-post-target
commit interval. These small numbers are neither a provider RTO nor a
production data-loss bound. No production settings, roles, routes or
default test commands are changed.
