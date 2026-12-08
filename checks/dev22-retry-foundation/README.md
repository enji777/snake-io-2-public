# DEV-22 · disconnected SQLite retry foundation

Repository test files only: no server imports, application migrations,
listener, admin route, account data, payout worker or real reward queue.
Node 24 runs two independently created disposable SQLite fixtures, and
the pure disposition model has its own focused tests.

From this directory, in an isolated source extraction:

    NODE=$(command -v node)
    "$NODE" --test queue-disposition.test.mjs
    for fixture in retry disposition; do
      TMPDIR_OWNED=$(mktemp -d)
      if [ "$fixture" = retry ]; then
        set -- queue-manual-retry.mjs --owned-local-queue-manual-retry
      else
        set -- queue-disposition-sqlite.mjs --owned-local-queue-disposition
      fi
      env -i PATH="$(dirname "$NODE"):/usr/bin:/bin" TMPDIR="$TMPDIR_OWNED" LANG=C LC_ALL=C TZ=UTC \
        timeout --signal=TERM --kill-after=3s 30s "$NODE" --disable-warning=ExperimentalWarning "$@"
      rmdir "$TMPDIR_OWNED"
    done

Without the exact opt-in flag each executable is inert. Failure evidence
only prints a generic phase. Each run removes only its own fixture after
confirmed connections close. Evidence should only contain counts, bounded
generic enums and booleans, not raw event/account IDs, timestamps, fixture
paths, balances, errors, payloads or credentials.

The archived disposition fixture proves that explicit blocked reason/time
has a distinct persisted state and does not become due simply by aging
or repeated attempts. It compares a complete selection with a bounded 64
row prefix whose real overflow row is itself blocked. A zero in the
prefix is not a zero for the whole queue. The pure archived model separately
rejects invalid/contradictory inputs rather than describing them as empty.

The retry fixture has two synthetic rows: one explicitly blocked and one
already settled. It injects an audit failure after the update has become
visible inside the transaction, then verifies complete rollback. The
subsequent retry atomically changes only the original blocked row to due
pending and records exactly one accepted command. It drops the reply
after commit, closes the writer, opens a different connection and retries
the same command. Replay returns the original decision and timestamp
without another write. A fresh command for the now-pending row or
already-settled row is inert; using the accepted command for a different
event is rejected. Payload bytes, digest, event identity, attempts,
queued time, rule, receipts, ledger and wallet are unchanged. The final
file is reopened read-only and compared. The dropped reply is an isolated
simulation at the commit boundary, not a real HTTP failure or process-crash
test. Authorization is a fixed fixture input, never a real operator role.

## Work still required to mount a real PostgreSQL operator action

1. **Real durable disposition and migration.** The current application
   receipts hold retry and settlement metadata, not an explicit blocked
   pair/generation. The read-only panel's 3+ attempts label means review,
   not blocked. Introduce a versioned reason/time and generation (or equivalent
   event-version binding), migrate old rows as pending, and test worker
   selection/index exclusion of explicit blocked rows inside the same
   transaction. Classify only durable, trustworthy evidence; neither count,
   age, backoff nor an arbitrary driver error makes a block.
2. **Approved scope and privilege.** Use a separate authenticated operator
   role/capability with least-privilege actions and a scoped opaque event
   handle, not the ordinary account or worker DB grant. Set exact origin
   and CSRF controls, bounded input/rates, authorized revalidation and
   explicit action confirmation. Authorization must be checked on replay
   too. No direct operator access to arbitrary SQL, wallet, ledger,
   credential data or raw receipts. Record actor/scope/decision in an
   independently reviewable audit without secret or payload fields.
3. **Atomic command and race handling.** Bind the command ID to operator
   authority, scope, same immutable event and expected block generation.
   Under locks or equivalent transaction preconditions, accept only the
   matching unsettled explicit block, append one immutable audit decision
   and reschedule only that original event. Concurrent duplicate commands,
   stale block views, audit failure, retry-vs-worker settlement, re-blocking,
   different event binding, lost acknowledgement and process/DB restart
   need actual isolated PG proofs. Replay returns the original command
   decision, not a fabricated current payout status.
4. **Separate business remediation from money.** Requeue only an approved
   block known to be safe to reconsider (for example after fixing the
   compatible policy/worker); an unchanged integrity conflict is not
   fixed by clearing its flag. The command never awards coins, edits
   payloads or forces settlement. Existing authorized and idempotent
   worker/ledger rules alone decide later payout or lawful zero. Verify
   no financial mutation by the command and no duplicate receipt/ledger
   entry if the worker later processes it. Keep the current app panel
   read-only until those controls, migration/recovery and browser evidence
   exist and are separately reviewed.
