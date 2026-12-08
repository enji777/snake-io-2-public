# DEV-22 · disconnected native PostgreSQL worker race

These additions are a second opt-in check for the same disposable retry
fixture. Existing retry SQL and its check are unchanged. This check creates
a new native PostgreSQL 17.12 data root, its own synthetic schema, fixed
synthetic users/wallet, ephemeral credentials and numeric loopback listener.
There is no application migration, worker, router, external destination,
operator UI or real data.

From this directory with locked repo PostgreSQL test dependencies and an
unprivileged Linux Node 24 process:

    NODE=$(command -v node)
    TMPDIR_OWNED=$(mktemp -d)
    env -i PATH="$(dirname "$NODE"):/usr/bin:/bin" TMPDIR="$TMPDIR_OWNED" LANG=C LC_ALL=C TZ=UTC \
      timeout --signal=TERM --kill-after=5s 42s "$NODE" worker-race.mjs --owned-local-native-worker-race
    rmdir "$TMPDIR_OWNED"

Without the exact opt-in bit the script creates nothing. It checks private
directory ownership, backend/postmaster ancestry and exact loopback
identities before using the synthetic database. No argument/environment
can choose a target database or scope. The report never prints event or
operation identifiers, fixture paths, payloads, timestamps, passwords,
raw SQL errors or wallet snapshots.

The additional SQL grants the fixture worker only EXECUTE on its narrow
routine, which verifies the fixed worker role and scope incarnation. It
claims a due, pending, integrity-checked event using a native skip-locked row
read. Within the same PostgreSQL transaction it writes one synthetic
receipt, one synthetic 10-coin ledger entry, credits the single fixed
fixture wallet and marks the existing event settled. It never rewrites the
event payload, digest, attempts or rule, nor changes authority. The operator
can only run the separate scoped retry command; it has no worker function.
Neither runtime fixture login can directly access financial, authority or
queue tables. Explicit PostgreSQL grants, not app convention, make those
boundaries observable. The authority epoch check is only an immutable
fixture guard: application leader failover and live rotation are not modeled.

The actual test proves, with separate physical PostgreSQL sessions:

1. Worker sees neither a blocked event nor one whose retry update is still
   uncommitted. The wrong authority epoch cannot claim even after enqueue.
2. With the worker transaction open and its target row physically locked
   (a separate NOWAIT read gets 55P03), a competing worker skips the row.
   Concurrent old retry returns the unchanged audit decision; a fresh retry
   cannot change the pending row. Observers do not see any in-flight credit
   or terminal event.
3. Disconnect the first worker before COMMIT. PostgreSQL rolls back the full
   staged settlement and releases the actual event. A subsequent worker
   claims it while another concurrent worker again cannot take it.
4. Commit the second worker, drop the committed application reply, and
   reconnect both roles with fresh native sessions. The worker produces
   no duplicate and retry returns the original operator command result.
   One new receipt/ledger result and one wallet increment exist, with the
   earlier synthetic financial rows intact. Exactly one prior operator
   audit and unchanged authority/event fields remain.

This is not a PG server restart or lost PG-wire COMMIT-response proof,
application/production payout, account/CSRF/RBAC implementation, privacy
approval, real abort/final authority or release check. The disconnect
before commit is a real test-client socket closure; loss after commit is
the fixture deliberately dropping the application reply. Nothing here
should be applied against the existing game database or mounted as an
operator endpoint.
