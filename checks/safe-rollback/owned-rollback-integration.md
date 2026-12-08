# DEV-22 local refusal and explicit return to archived runtime

Run from the rehearsed candidate with the known prior archive already unpacked:

```sh
SNAKE_QA_PRIOR_ROOT=/absolute/path/to/archived/Snake-io \
  node --test checks/safe-rollback/owned-rollback-integration.test.mjs
```

The digest is pinned to the sorted path+SHA-256 manifest of `server.mjs`,
`accounts/`, `online/`, `unified/`, `dist/`, and `staging/`, excluding `node_modules`.
The candidate and the separate archived runtime carry the same application
bytes by design. A2 starts by importing the archive's actual unified entry
point, after its child independently reads the archive's runtime digest.
There is no claim of testing migration between different revisions.

The real process chain is A → B → explicit A2, with no phase having concurrent
game owners. A signs a synthetic account, plays a timed round, records a
durable terminal receipt and exits cleanly. An owned, preinstalled temporary
SQLite trigger intentionally defers payout while A is alive (the matching
persistence message is expected). Only between A exit and B launch the test
drops the trigger, without changing receipt or queue metadata.

B's worker consumes the genuine queued receipt and the wallet reaches 110.
B answers real HTTP `/health` 200 and local `/ready` 503 using the built-in
private readiness path with an intentionally negative authority signal.
Ingress gives 503 while parked; the failed cutover never starts another
process. An explicit restore proves B exits normally first and verifies the
archive hash. The fresh A2 process opens the same canonical device/inode,
reports health and the same match and payout; ingress is still parked until
its ready callback returns. It then admits a new signed timed-room request
(201). The original receipt bytes, one +10 ledger entry, empty outbox, balance,
schema, and SQLite `quick_check` remain unchanged throughout return.

This only tests the controlled local route, these cooperating app owners
and files deliberately owned by this fixture. It does not certify external
proxies, host readiness, all possible SQLite writers, actual downgrades,
production rollback, downtime or user data.
