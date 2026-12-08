# Guarded ingress cutover: owned two-process integration

```sh
node --test checks/safe-cutover/owned-routing-integration.test.mjs
```

The same numeric-loopback HTTP ingress obtains its destination from the real
local sequencer. Forked A and B run the unmodified unified app, with shortened
ordinary round settings for the fixture. They open the same disposable SQLite
path and inode in sequence. A actually begins a durable timed match for a
synthetic account before the sequence. A's new admission is fenced (503), but
A still serves input (200) and delivers the real finished SSE frame with ACK
1. The harness independently confirms A exited normally before starting B.
While parked, ingress admits no requests, including after B answered health
but before the ready callback returns. Fresh signed admission goes to B
(201) after the change.

The historical receipt and balance are secondary checks, not a new storage
contract: a fixture-only trigger installed before A starts blocks reward
insertion (expected `fixture_delayed_payout` in the log). A closes with one
terminal receipt and its exact queued copy, and no reward applied. The harness
removes the trigger only while neither A nor B holds authority. Without editing
the receipt, retry metadata or worker code, B's ordinary worker processes the
due receipt while ingress is still parked. One +10 ledger entry pays it,
producing balance 110 and one authoritative history row; B shows the same
receipt after routing changes.

This proves the ordering only for the modeled fixture and these cooperating
owned app processes. Neither external ingress/provider behavior, raw SQLite
writers, a hosted deployment, downtime, browser rendering, nor a cross-version
schema rollback were tested or modified.
