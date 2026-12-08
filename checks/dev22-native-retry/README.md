# DEV-22 · disconnected native PostgreSQL retry transaction

From this fixture directory with locked repo PostgreSQL test dependencies
and an unprivileged Linux Node 24 process:

    NODE=$(command -v node)
    TMPDIR_OWNED=$(mktemp -d)
    env -i PATH="$(dirname "$NODE"):/usr/bin:/bin" TMPDIR="$TMPDIR_OWNED" LANG=C LC_ALL=C TZ=UTC \
      timeout --signal=TERM --kill-after=5s 35s "$NODE" run.mjs --owned-local-native-queue-retry
    rmdir "$TMPDIR_OWNED"

Without the exact opt-in flag the harness loads no PG driver, creates
nothing and prints an inert skip. The fixture accepts no database path,
target, port, account or credential input. It creates a private PostgreSQL
17.12 data root with a direct child postmaster on numeric loopback only,
ephemeral credentials, synchronous commit and fsync. Verify actual backend
parentage and listener identity before applying the synthetic fixture.
Neither application migrations nor the actual reward worker are used.
The separately named database has no game schema or real records. It
restricts runtime fixture credentials to this DB and removes the
owned test directory only after client closure and verified child stop.

The synthetic contract is an atomic conditional transition from explicitly
blocked and unsettled to due pending, with an immutable operation decision.
A direct fixture operator login is mapped to a fixed scope. Its only useful
schema permission is EXECUTE on a narrow retry definer function; it cannot
read event/audit/receipt/ledger/wallet tables, alter state directly, or
invoke the worker fixture. Application login/UI/ACL/CSRF are not modeled.
The command locks this actor's scoped binding and checks exact operation,
event and expected block generation. Ineligible state, scope, generation
or different replay binding returns no decision, with no mutation. A
matching replay returns its originally committed decision/time regardless
of future worker state. The independent worker role can check only due
pending eligibility with a real skip-locked row read.

Actual test evidence in this fixture:

- An audit trigger sees the already changed event in the same PostgreSQL
  transaction and fails. The entire change is rolled back, including due
  state, with no difference in any financial or audit row.
- Two independent operator connections genuinely contend for the same
  command, observed by the owner through native lock inspection. One
  transition and one audit commit. The worker cannot see a due event before
  commit and sees exactly the original event afterward.
- The first requester loses the application reply after commit. A fresh
  operator connection replays the operation and receives the original audit
  decision/time, as does the concurrent waiter. There is no extra write.
  This deliberately drops a committed application reply; it is **not** a
  network interruption of PG's own COMMIT response or a restart test.
- Wrong scope/event, stale or absent version, settled and already-pending
  commands remain inert. A test-only owner re-block creates generation
  eight of the same event; a stale generation-seven command cannot release
  it. Replaying a prior accepted operation still returns only its old
  decision, not a new update or current payout status.
- Receipt, ledger, wallet, event payload bytes/digest, attempts and rule
  remain unchanged. Successful output contains only counts and booleans,
  never fixture IDs, raw SQL errors, payload, times or credentials.

Not a game migration, authorization/payout implementation or release gate.
Real use still needs reviewed native migration with real-worker exclusion,
scoped authenticated action tokens and audited operator policy, canonical
classification and remediation, blocked-version ownership/rotation rules,
real command/worker and shutdown/restart proofs, integration with the existing
narrow operator read-back UI, and separately authorized rollout. Do not mount
the fixture or use it against an existing application database.
